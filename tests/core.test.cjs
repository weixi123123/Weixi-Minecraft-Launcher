'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {
  offlineUuid, offlineNameValid, splitArgs, safeJoin, hashBuffer, cleanError,
} = require('../electron/lib/util.cjs');
const { parseJavaMajor } = require('../electron/lib/java.cjs');
const { ConfigStore, createDefaults, validatePatch, ConfigError } = require('../electron/lib/config.cjs');
const {
  evaluateRules, evaluateArguments, parseMavenCoordinate, mavenArtifactPath,
  resolveLibraryArtifacts, resolveVersionChain, buildLaunchArgs, mirrorUrl,
  compareVersions, normalizeNeoForgeCoordinates, parseLog4jXmlEvent, modrinthCdnCandidates,
  MinecraftManager,
} = require('../electron/lib/minecraft.cjs');
const { TaskManager } = require('../electron/lib/tasks.cjs');
const { staleModFilenames } = require('../electron/lib/modrinth.cjs');

const WINDOWS_X64 = { name: 'windows', arch: 'x64', version: '10.0.19045' };

test('offline UUID follows Java nameUUIDFromBytes format and is deterministic', () => {
  const a = offlineUuid('Notch');
  const b = offlineUuid('Notch');
  assert.equal(a, b);
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-3[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notEqual(a, offlineUuid('notch'));
  assert.equal(offlineUuid('Notch'), 'b50ad385-829d-3141-a216-7e7d7539ba7f');
  assert.equal(offlineNameValid('Steve_01'), true);
  assert.equal(offlineNameValid('ab'), false);
  assert.equal(offlineNameValid('中文玩家'), false);
  assert.equal(offlineNameValid('name-with-dash'), false);
});

test('command-line splitter handles quotes, escapes and errors', () => {
  assert.deepEqual(splitArgs('--demo -Xmx2G'), ['--demo', '-Xmx2G']);
  assert.deepEqual(splitArgs('--path "C:\\My Games\\MC" --name \'hello world\''), ['--path', 'C:\\My Games\\MC', '--name', 'hello world']);
  assert.deepEqual(splitArgs('a "b \\"c\\""'), ['a', 'b "c"']);
  assert.deepEqual(splitArgs('   '), []);
  assert.throws(() => splitArgs('"unclosed'), /引号/);
});

test('safeJoin rejects traversal and absolute escapes', () => {
  const base = path.resolve('D:/wcl/test-root');
  assert.equal(safeJoin(base, 'foo', 'bar.jar'), path.join(base, 'foo', 'bar.jar'));
  assert.throws(() => safeJoin(base, '..', 'secret.txt'), /不安全/);
  assert.throws(() => safeJoin(base, 'foo', '..', '..', 'secret.txt'), /不安全/);
  assert.doesNotThrow(() => safeJoin(base, 'a..b'));
});

test('Java major version parsing covers legacy and modern strings', () => {
  assert.equal(parseJavaMajor('1.8.0_412'), 8);
  assert.equal(parseJavaMajor('17.0.11'), 17);
  assert.equal(parseJavaMajor('21'), 21);
  assert.equal(parseJavaMajor('25-ea'), 25);
  assert.equal(parseJavaMajor('bad'), 0);
});

test('Minecraft rules evaluate OS, arch, version ranges and features', () => {
  const winOnly = [{ action: 'allow', os: { name: 'windows' } }];
  assert.equal(evaluateRules(undefined, {}, WINDOWS_X64), true);
  assert.equal(evaluateRules(winOnly, {}, WINDOWS_X64), true);
  assert.equal(evaluateRules(winOnly, {}, { name: 'osx', arch: 'x64', version: '14' }), false);
  const notX86 = [
    { action: 'allow', os: { name: 'windows' } },
    { action: 'disallow', os: { name: 'windows', arch: 'x86' } },
  ];
  assert.equal(evaluateRules(notX86, {}, WINDOWS_X64), true);
  assert.equal(evaluateRules(notX86, {}, { ...WINDOWS_X64, arch: 'x86' }), false);
  const versionRange = [{ action: 'allow', os: { name: 'windows', versionRange: { min: '10.0.17134' } } }];
  assert.equal(evaluateRules(versionRange, {}, WINDOWS_X64), true);
  assert.equal(evaluateRules(versionRange, {}, { ...WINDOWS_X64, version: '10.0.10240' }), false);
  const demo = [{ action: 'allow', features: { is_demo_user: true } }];
  assert.equal(evaluateRules(demo, { is_demo_user: false }, WINDOWS_X64), false);
  assert.equal(evaluateRules(demo, { is_demo_user: true }, WINDOWS_X64), true);
});

test('version arguments honour rule objects and flatten values', () => {
  const args = [
    '--username', '${auth_player_name}',
    { rules: [{ action: 'allow', features: { has_custom_resolution: true } }], value: ['--width', '${resolution_width}'] },
    { rules: [{ action: 'allow', features: { is_demo_user: true } }], value: '--demo' },
    { rules: [{ action: 'allow', os: { name: 'osx' } }], value: '--mac' },
    { rules: [{ action: 'allow', os: { name: 'windows' } }], value: '--win' },
  ];
  assert.deepEqual(evaluateArguments(args, { has_custom_resolution: true }, WINDOWS_X64), ['--username', '${auth_player_name}', '--width', '${resolution_width}', '--win']);
  assert.deepEqual(evaluateArguments(args, {}, WINDOWS_X64), ['--username', '${auth_player_name}', '--win']);
});

test('Maven coordinates and default artifact paths', () => {
  const a = parseMavenCoordinate('org.lwjgl:lwjgl:3.3.3:natives-windows');
  assert.deepEqual(a, { group: 'org.lwjgl', artifact: 'lwjgl', version: '3.3.3', classifier: 'natives-windows', extension: 'jar' });
  assert.equal(mavenArtifactPath(a), 'org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3-natives-windows.jar');
  const z = parseMavenCoordinate('net.neoforged:neoform:1.21.1-20240808.144430@zip');
  assert.equal(z.extension, 'zip');
  assert.equal(z.classifier, '');
});

test('library resolution selects modern natives and legacy classifier jars', () => {
  const libraries = [
    {
      name: 'org.lwjgl:lwjgl:3.3.3',
      downloads: { artifact: { path: 'org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3.jar', url: 'https://libraries.minecraft.net/x.jar', sha1: 'a', size: 10 } },
    },
    {
      name: 'org.lwjgl:lwjgl:3.3.3:natives-windows',
      downloads: { artifact: { path: 'org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3-natives-windows.jar', url: 'https://libraries.minecraft.net/n.jar', sha1: 'b', size: 20 } },
    },
    {
      name: 'org.lwjgl:lwjgl:3.3.3:natives-linux',
      downloads: { artifact: { path: 'org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3-natives-linux.jar', url: 'https://libraries.minecraft.net/l.jar', sha1: 'c', size: 30 } },
      rules: [{ action: 'allow', os: { name: 'linux' } }],
    },
    {
      name: 'org.lwjgl:lwjgl:3.3.3:natives-windows-arm64',
      downloads: { artifact: { path: 'org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3-natives-windows-arm64.jar', url: 'https://libraries.minecraft.net/arm64.jar', sha1: 'arm', size: 21 } },
    },
    {
      name: 'org.lwjgl:lwjgl:3.3.3:natives-windows-x86',
      downloads: { artifact: { path: 'org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3-natives-windows-x86.jar', url: 'https://libraries.minecraft.net/x86.jar', sha1: 'x86', size: 22 } },
    },
    {
      name: 'org.lwjgl.lwjgl:lwjgl-platform:2.9.4-nightly-20150209',
      extract: { exclude: ['META-INF/'] },
      natives: { windows: 'natives-windows' },
      downloads: {
        artifact: { path: 'org/lwjgl/lwjgl/lwjgl-platform/2.9.4-nightly-20150209/lwjgl-platform-2.9.4-nightly-20150209.jar', url: 'https://libraries.minecraft.net/p.jar', sha1: 'd', size: 40 },
        classifiers: { 'natives-windows': { path: 'org/lwjgl/lwjgl/lwjgl-platform/2.9.4-nightly-20150209/lwjgl-platform-2.9.4-nightly-20150209-natives-windows.jar', url: 'https://libraries.minecraft.net/pn.jar', sha1: 'e', size: 50 } },
      },
    },
    {
      name: 'org.example:conflict:1.0',
      downloads: { artifact: { path: 'org/example/conflict/1.0/conflict-1.0.jar', url: 'https://libraries.minecraft.net/old.jar', sha1: 'old', size: 1 } },
    },
    {
      name: 'org.example:conflict:2.0',
      downloads: { artifact: { path: 'org/example/conflict/2.0/conflict-2.0.jar', url: 'https://libraries.minecraft.net/new.jar', sha1: 'new', size: 2 } },
    },
  ];
  const artifacts = resolveLibraryArtifacts(libraries, WINDOWS_X64);
  const paths = artifacts.map((a) => a.path);
  assert.ok(paths.includes('org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3.jar'));
  assert.ok(paths.includes('org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3-natives-windows.jar'));
  assert.ok(!paths.some((p) => p.includes('natives-linux')));
  assert.ok(!paths.some((p) => p.includes('natives-windows-arm64')));
  assert.ok(!paths.some((p) => p.includes('natives-windows-x86')));
  const legacy = artifacts.find((a) => a.path.includes('lwjgl-platform-2.9.4') && a.path.includes('natives-windows'));
  assert.ok(legacy, 'legacy native classifier must be present');
  assert.deepEqual(legacy.extract.exclude, ['META-INF/']);
  assert.equal(legacy.sha1, 'e');
  const conflict = artifacts.filter((a) => a.path.includes('/conflict/'));
  assert.equal(conflict.length, 1);
  assert.equal(conflict[0].sha1, 'new', 'child library must override parent version');
});

async function makeVersionFixture() {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'starisle-versions-'));
  const versionsDir = path.join(dir, 'versions');
  const parentDir = path.join(versionsDir, '1.20.1');
  const childDir = path.join(versionsDir, '1.20.1-forge-47.4.0');
  await fsp.mkdir(parentDir, { recursive: true });
  await fsp.mkdir(childDir, { recursive: true });
  const parent = {
    id: '1.20.1', type: 'release', mainClass: 'net.minecraft.client.main.Main', assets: '5', javaVersion: { majorVersion: 17 },
    assetIndex: { id: '5', url: 'https://example.invalid/index.json', sha1: 'abc', size: 100 },
    downloads: { client: { url: 'https://example.invalid/client.jar', sha1: 'deadbeef', size: 1000 } },
    arguments: {
      jvm: ['-Djava.library.path=${natives_directory}', '-cp', '${classpath}'],
      game: ['--username', '${auth_player_name}', '--version', '${version_name}', '--gameDir', '${game_directory}', { rules: [{ action: 'allow', features: { has_custom_resolution: true } }], value: ['--width', '${resolution_width}', '--height', '${resolution_height}'] }],
    },
    libraries: [{ name: 'org.example:parent:1', downloads: { artifact: { path: 'org/example/parent/1/parent-1.jar', url: 'https://libraries.minecraft.net/parent.jar', sha1: 'p', size: 10 } } }],
  };
  const child = {
    id: '1.20.1-forge-47.4.0', inheritsFrom: '1.20.1', type: 'release', mainClass: 'cpw.mods.bootstraplauncher.BootstrapLauncher',
    arguments: { jvm: ['-DlibraryDirectory=${library_directory}', '-DignoreList=client-extra,${version_name}.jar', '-p', '${library_directory}/module.jar'], game: ['--launchTarget', 'forgeclient'] },
    libraries: [
      { name: 'org.example:parent:1', downloads: { artifact: { path: 'org/example/parent/1/parent-1.jar', url: 'https://libraries.minecraft.net/parent.jar', sha1: 'p2', size: 11 } } },
      { name: 'org.example:child:2', downloads: { artifact: { path: 'org/example/child/2/child-2.jar', url: 'https://libraries.minecraft.net/child.jar', sha1: 'c', size: 20 } } },
    ],
  };
  await fsp.writeFile(path.join(parentDir, '1.20.1.json'), JSON.stringify(parent));
  await fsp.writeFile(path.join(childDir, '1.20.1-forge-47.4.0.json'), JSON.stringify(child));
  return { dir, versionsDir };
}

test('inheritance chain merges arguments, libraries, assets and client owner', async () => {
  const fixture = await makeVersionFixture();
  try {
    const resolved = await resolveVersionChain('1.20.1-forge-47.4.0', fixture.versionsDir);
    assert.equal(resolved.mainClass, 'cpw.mods.bootstraplauncher.BootstrapLauncher');
    assert.equal(resolved.javaVersion.majorVersion, 17);
    assert.equal(resolved.assetIndex.id, '5');
    assert.equal(resolved.clientVersionId, '1.20.1');
    assert.equal(resolved.clientDownload.sha1, 'deadbeef');
    assert.deepEqual(resolved.chainIds, ['1.20.1', '1.20.1-forge-47.4.0']);
    assert.equal(resolved.libraries.length, 3);
    assert.equal(resolved.arguments.game.at(-1), 'forgeclient');
    const args = buildLaunchArgs({
      resolved,
      instance: { id: 'custom-instance' },
      auth: { name: 'Alex', uuid: '0123456789abcdef0123456789abcdef', accessToken: 'token', userType: 'legacy', clientId: '', xuid: '' },
      settings: { minMemoryMb: 512, maxMemoryMb: 4096, width: 1440, height: 900, fullscreen: true, jvmArgs: '-XX:+UseG1GC -Dcustom="hello world"', gameArgs: '--demo --extra "a b"' },
      gameDir: fixture.dir,
      librariesDir: path.join(fixture.dir, 'libraries'),
      nativesDir: path.join(fixture.dir, 'natives', 'custom-instance'),
    });
    const joined = args.args.join(' | ');
    assert.ok(args.args.includes('-Xms512m'));
    assert.ok(args.args.includes('-Xmx4096m'));
    assert.ok(args.args.includes('-Dcustom=hello world'));
    assert.ok(joined.includes(`-DlibraryDirectory=${path.join(fixture.dir, 'libraries')}`));
    assert.ok(joined.includes(`--gameDir | ${path.join(fixture.dir, 'versions', 'custom-instance')}`));
    assert.ok(joined.includes('--version | 1.20.1-forge-47.4.0'));
    assert.ok(joined.includes('--width | 1440'));
    assert.ok(joined.includes('--fullscreen'));
    assert.ok(joined.includes('--extra | a b'));
    assert.ok(args.args.includes('-DignoreList=client-extra,1.20.1.jar'), 'ignoreList must contain the raw inherited client jar name');
    assert.ok(args.classpath.includes(path.join('versions', '1.20.1', '1.20.1.jar')));
    assert.ok(args.classpath.includes('org/example/child/2/child-2.jar'.replace(/\//g, path.sep)));
    assert.equal(args.args[args.args.indexOf('cpw.mods.bootstraplauncher.BootstrapLauncher') + 1], '--username');
    assert.ok(!args.args.some((a) => a.includes('${')));
    await assert.rejects(() => resolveVersionChain('missing-version', fixture.versionsDir), /缺少版本文件/);
  } finally {
    await fsp.rm(fixture.dir, { recursive: true, force: true });
  }
});

test('mirror URL mapping covers Mojang, assets and Maven hosts', () => {
  assert.equal(mirrorUrl('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'), 'https://bmclapi2.bangbang93.com/mc/game/version_manifest_v2.json');
  assert.equal(mirrorUrl('https://resources.download.minecraft.net/ab/abcdef'), 'https://bmclapi2.bangbang93.com/assets/ab/abcdef');
  assert.equal(mirrorUrl('https://libraries.minecraft.net/org/example/a.jar'), 'https://bmclapi2.bangbang93.com/maven/org/example/a.jar');
  assert.equal(mirrorUrl('https://maven.minecraftforge.net/net/minecraftforge/a.jar'), 'https://bmclapi2.bangbang93.com/maven/net/minecraftforge/a.jar');
  assert.equal(mirrorUrl('https://maven.neoforged.net/releases/net/neoforged/a.jar'), 'https://bmclapi2.bangbang93.com/maven/net/neoforged/a.jar');
  assert.equal(mirrorUrl('https://cdn.modrinth.com/data/a.jar'), 'https://cdn.modrinth.com/data/a.jar');
});

test('NeoForge coordinate normalization handles modern and legacy artifacts', () => {
  assert.deepEqual(normalizeNeoForgeCoordinates('1.20.1', '1.20.1-47.1.106'), { legacy: true, full: '1.20.1-47.1.106', group: 'net/neoforged/forge', artifact: 'forge', file: 'forge-1.20.1-47.1.106-installer.jar' });
  assert.deepEqual(normalizeNeoForgeCoordinates('1.21.1', '21.1.72'), { legacy: false, full: '21.1.72', group: 'net/neoforged/neoforge', artifact: 'neoforge', file: 'neoforge-21.1.72-installer.jar' });
  assert.ok(compareVersions('21.1.72', '21.1.9') > 0);
});

test('TaskManager reports progress, success, failure and de-duplicates keys', async () => {
  const events = [];
  const manager = new TaskManager((channel, payload) => events.push({ channel, payload }));
  const result = await manager.run({ title: '测试任务', type: 'test', key: 'same' }, async (ctx) => {
    ctx.progress(20, '开始');
    await new Promise((resolve) => setTimeout(resolve, 110));
    ctx.progress(70, '继续');
    await new Promise((resolve) => setTimeout(resolve, 110));
    return 42;
  });
  assert.equal(result, 42);
  assert.equal(manager.list()[0].status, 'done');
  assert.equal(manager.list()[0].progress, 100);
  await assert.rejects(() => manager.run({ title: '失败任务' }, async () => { throw new Error('boom'); }), /boom/);
  assert.equal(manager.list()[0].status, 'error');
  assert.equal(manager.list()[0].error, 'boom');
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const first = manager.run({ title: '占用', key: 'locked' }, async () => { await gate; return 1; });
  await assert.rejects(() => manager.run({ title: '冲突', key: 'locked' }, async () => 2), /已经在进行中/);
  release();
  assert.equal(await first, 1);
  assert.ok(events.some((e) => e.channel === 'task:update' && e.payload.progress === 70));
});

test('ConfigStore validates settings, persists atomically and protects accounts', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'starisle-config-'));
  try {
    const store = new ConfigStore(path.join(dir, 'config.json'), { defaultsFactory: () => ({ ...createDefaults(), gameDir: path.join(dir, 'game') }) });
    await store.load();
    assert.equal(store.get().gameDir, path.join(dir, 'game'));
    assert.equal(store.get().accent, 'sakura');
    const updated = await store.update({ accent: 'violet', maxMemoryMb: 6144, minMemoryMb: 1024, downloadConcurrency: 12, javaMode: 'manual', javaPath: 'C:\\Java\\bin\\java.exe' });
    assert.equal(updated.accent, 'violet');
    assert.equal(updated.maxMemoryMb, 6144);
    assert.equal(updated.javaMode, 'manual');
    await assert.rejects(() => store.update({ minMemoryMb: 8192 }), /最小内存不能大于最大内存/);
    await assert.rejects(() => store.update({ accent: 'neon' }), /强调色/);
    await assert.rejects(() => store.update({ accounts: [] }), /不可直接修改/);
    await assert.rejects(() => store.update({ unknownField: 1 }), /未知设置项/);
    const reloaded = new ConfigStore(path.join(dir, 'config.json'), { defaultsFactory: () => ({ ...createDefaults(), gameDir: path.join(dir, 'game') }) });
    await reloaded.load();
    assert.equal(reloaded.get().downloadConcurrency, 12);
    assert.equal(reloaded.get().accent, 'violet');
    assert.throws(() => validatePatch({ gameDir: 'relative/path' }, store.get()), ConfigError);
    assert.throws(() => validatePatch({ javaMode: 'magic' }, store.get()), /Java 运行时模式/);
    // A stale Client ID from an older build must not override built-in login.
    const legacy = JSON.parse(await fsp.readFile(path.join(dir, 'config.json'), 'utf8'));
    legacy.msClientId = 'f1d5dc15-7d69-4c2b-a0cc-cff78658dc78';
    await fsp.writeFile(path.join(dir, 'config.json'), JSON.stringify(legacy));
    const migrated = new ConfigStore(path.join(dir, 'config.json'), { defaultsFactory: () => ({ ...createDefaults(), gameDir: path.join(dir, 'game') }) });
    await migrated.load();
    assert.equal('msClientId' in migrated.get(), false);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('cleanError strips Electron IPC prefixes', () => {
  assert.equal(cleanError(new Error("Error invoking remote method 'foo': Error: broken")), 'broken');
  assert.equal(cleanError('plain'), 'plain');
  assert.equal(cleanError(null), '未知错误');
});

test('hashBuffer computes stable digests', () => {
  assert.equal(hashBuffer(Buffer.from('abc'), 'sha1'), 'a9993e364706816aba3e25717850c26c9cd0d89d');
});

test('log4j XML console events are converted to readable lines', () => {
  const raw = [
    '<log4j:Event logger="net.minecraft.class_310" timestamp="1798779565015" level="INFO" thread="Render thread">',
    '  <log4j:Message><![CDATA[Setting user: StarGazer]]></log4j:Message>',
    '</log4j:Event>',
  ].join('\n');
  const parsed = parseLog4jXmlEvent(raw);
  assert.ok(parsed);
  assert.equal(parsed.level, 'INFO');
  assert.equal(parsed.time, 1798779565015);
  assert.equal(parsed.text, '[Render thread/INFO] [net.minecraft.class_310]: Setting user: StarGazer');

  const withThrowable = '<log4j:Event logger="Test" timestamp="1" level="ERROR" thread="main"><log4j:Message><![CDATA[Something failed\nsecond line]]></log4j:Message><log4j:Throwable><![CDATA[java.lang.RuntimeException: boom\n\tat Test.java:1]]></log4j:Throwable></log4j:Event>';
  const errorEvent = parseLog4jXmlEvent(withThrowable);
  assert.match(errorEvent.text, /^\[main\/ERROR\] \[Test\]: Something failed/);
  assert.match(errorEvent.text, /second line/);
  assert.match(errorEvent.text, /java\.lang\.RuntimeException: boom/);
  assert.equal(parseLog4jXmlEvent('plain text'), null);
});

test('duplicate mod versions are replaced instead of left side by side', () => {
  const planned = [
    { filename: 'iris-fabric-1.8.14+mc1.21.1.jar', version: { projectId: 'iris' } },
    { filename: 'sodium-fabric-0.8.13+mc1.21.1.jar', version: { projectId: 'sodium' } },
  ];
  const existing = [
    { filename: 'sodium-fabric-0.8.15+mc1.21.1.jar', baseFilename: 'sodium-fabric-0.8.15+mc1.21.1.jar', projectId: 'sodium', enabled: true },
    { filename: 'sodium-fabric-0.8.13+mc1.21.1.jar.disabled', baseFilename: 'sodium-fabric-0.8.13+mc1.21.1.jar', projectId: 'sodium', enabled: false },
    { filename: 'lithium-fabric.jar', baseFilename: 'lithium-fabric.jar', projectId: 'lithium', enabled: true },
    { filename: 'iris-fabric-1.8.14+mc1.21.1.jar', baseFilename: 'iris-fabric-1.8.14+mc1.21.1.jar', projectId: 'iris', enabled: true },
  ];
  const stale = staleModFilenames(existing, planned);
  assert.ok(stale.includes('sodium-fabric-0.8.15+mc1.21.1.jar'));
  assert.ok(stale.includes('sodium-fabric-0.8.13+mc1.21.1.jar.disabled'));
  assert.ok(!stale.includes('lithium-fabric.jar'));
  assert.ok(!stale.includes('iris-fabric-1.8.14+mc1.21.1.jar'));
});

test('Modrinth CDN URLs gain raw and mirror candidates', () => {
  const pathName = '/data/Ha28R6CL/versions/Pd0xrHCw/fabric-language-kotlin-1.13.12%2Bkotlin.2.4.0.jar';
  const candidates = modrinthCdnCandidates(`https://cdn.modrinth.com${pathName}`);
  assert.ok(candidates);
  assert.equal(candidates.raw, `https://cdn-raw.modrinth.com${pathName}`);
  assert.equal(candidates.main, `https://cdn.modrinth.com${pathName}`);
  assert.equal(candidates.mirror, `https://mod.mcimirror.top${pathName}`);
  assert.equal(modrinthCdnCandidates('https://api.modrinth.com/v2/search'), null);
  assert.ok(modrinthCdnCandidates(`https://cdn-raw.modrinth.com${pathName}`));
});

test('the same game or loader can be installed multiple times as independent instances', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'starisle-multi-instance-'));
  try {
    const manager = new MinecraftManager({
      configStore: { get: () => ({ downloadConcurrency: 4, downloadSource: 'auto' }) },
      gameDir: dir,
      javaManager: {},
      taskManager: { run: async (_options, work) => work({ progress() {}, detail() {}, setTitle() {} }) },
      authService: {},
      emit() {},
    });
    let coreCalls = 0;
    manager.ensureVanillaCore = async () => { coreCalls += 1; return { id: '1.21.1' }; };
    const first = await manager.installVanilla('1.21.1');
    const second = await manager.installVanilla('1.21.1');
    const third = await manager.installVanilla('1.21.1');
    assert.equal(first.id, '1.21.1');
    assert.equal(first.name, 'Minecraft 1.21.1');
    assert.equal(second.id, '1.21.1-2');
    assert.equal(second.name, 'Minecraft 1.21.1 (2)');
    assert.equal(third.id, '1.21.1-3');
    assert.equal(second.versionId, '1.21.1');
    assert.equal(third.versionId, '1.21.1');
    assert.equal(coreCalls, 3, 'each download still verifies the shared core files');

    const fabricBase = { id: 'fabric-loader-0.20.1-1.21.1', name: '1.21.1 · Fabric 0.20.1', mcVersion: '1.21.1', loader: 'fabric', loaderVersion: '0.20.1', versionId: 'fabric-loader-0.20.1-1.21.1', source: 'manual', icon: null };
    const loaderFirst = await manager.addInstanceCopy(fabricBase);
    const loaderSecond = await manager.addInstanceCopy(fabricBase);
    assert.equal(loaderFirst.id, 'fabric-loader-0.20.1-1.21.1');
    assert.equal(loaderSecond.id, 'fabric-loader-0.20.1-1.21.1-2');
    assert.equal(loaderSecond.versionId, 'fabric-loader-0.20.1-1.21.1');
    assert.equal(loaderSecond.name, '1.21.1 · Fabric 0.20.1 (2)');
    const data = await manager.getInstances();
    assert.equal(data.instances.length, 5);
    assert.equal(data.activeId, loaderSecond.id);
    assert.equal(new Set(data.instances.map((i) => i.id)).size, 5);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});
