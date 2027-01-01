const STARS = [
  [44, 56, 1.4], [86, 120, 0.9], [130, 44, 1.1], [178, 86, 0.8], [222, 38, 1.5], [262, 108, 0.9],
  [304, 52, 1.2], [360, 82, 0.8], [398, 34, 1.3], [452, 64, 1.0], [494, 140, 0.9], [552, 44, 1.0],
  [596, 112, 1.3], [78, 186, 0.8], [146, 154, 1.0], [196, 128, 0.7], [570, 184, 0.8], [614, 58, 0.9],
  [26, 104, 0.8], [242, 148, 0.7], [424, 116, 0.8], [372, 146, 0.7],
];

export function FloatingIsland() {
  return (
    <div className="island-art" aria-hidden="true">
      <svg className="island-svg" viewBox="0 0 640 440" fill="none" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <radialGradient id="island-halo" cx="50%" cy="46%" r="56%">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity=".22" />
            <stop offset="60%" stopColor="var(--accent-2)" stopOpacity=".06" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="island-aurora-a" x1="70" y1="30" x2="520" y2="200">
            <stop offset="0%" stopColor="#5ce7cf" stopOpacity="0" />
            <stop offset="38%" stopColor="#5ce7cf" stopOpacity=".7" />
            <stop offset="70%" stopColor="#6e9dff" stopOpacity=".45" />
            <stop offset="100%" stopColor="#b898ff" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="island-aurora-b" x1="420" y1="0" x2="140" y2="230">
            <stop offset="0%" stopColor="#cba6ff" stopOpacity="0" />
            <stop offset="50%" stopColor="#89a8ff" stopOpacity=".5" />
            <stop offset="100%" stopColor="#5ce7cf" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="island-moon" x1="500" y1="46" x2="572" y2="120">
            <stop offset="0%" stopColor="#fff8dc" />
            <stop offset="100%" stopColor="#ffd694" />
          </linearGradient>
          <linearGradient id="island-grass-top" x1="180" y1="190" x2="490" y2="280">
            <stop offset="0%" stopColor="#b6f8d5" />
            <stop offset="38%" stopColor="#63e2bd" />
            <stop offset="100%" stopColor="#26ac9f" />
          </linearGradient>
          <linearGradient id="island-cliff" x1="250" y1="285" x2="420" y2="430">
            <stop offset="0%" stopColor="#2e4a70" />
            <stop offset="48%" stopColor="#1c304d" />
            <stop offset="100%" stopColor="#0c1729" />
          </linearGradient>
          <linearGradient id="island-water" x1="326" y1="288" x2="345" y2="406">
            <stop offset="0%" stopColor="#d1fbff" stopOpacity=".98" />
            <stop offset="36%" stopColor="#64ddff" stopOpacity=".92" />
            <stop offset="78%" stopColor="#3a9dff" stopOpacity=".7" />
            <stop offset="100%" stopColor="#66d6ff" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="island-leaf" x1="234" y1="160" x2="290" y2="218">
            <stop offset="0%" stopColor="#8ff2be" />
            <stop offset="55%" stopColor="#42c595" />
            <stop offset="100%" stopColor="#1c876f" />
          </linearGradient>
          <linearGradient id="island-leaf-dark" x1="410" y1="168" x2="460" y2="222">
            <stop offset="0%" stopColor="#72e4b0" />
            <stop offset="100%" stopColor="#1a7b67" />
          </linearGradient>
          <linearGradient id="island-crystal" x1="294" y1="110" x2="332" y2="184">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="32%" stopColor="#b8fff5" />
            <stop offset="68%" stopColor="var(--accent)" />
            <stop offset="100%" stopColor="#5b8dff" />
          </linearGradient>
          <radialGradient id="island-crystal-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity=".7" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="island-cloud" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#d6e9ff" stopOpacity=".3" />
            <stop offset="100%" stopColor="#7b9dd0" stopOpacity=".04" />
          </linearGradient>
          <linearGradient id="island-house" x1="364" y1="206" x2="408" y2="260">
            <stop offset="0%" stopColor="#f4d8ab" />
            <stop offset="100%" stopColor="#a98464" />
          </linearGradient>
          <linearGradient id="island-roof" x1="354" y1="206" x2="418" y2="234">
            <stop offset="0%" stopColor="#ff9d82" />
            <stop offset="100%" stopColor="#c35578" />
          </linearGradient>
          <linearGradient id="island-fade" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#07111f" stopOpacity="1" />
            <stop offset="16%" stopColor="#07111f" stopOpacity="0" />
            <stop offset="90%" stopColor="#07111f" stopOpacity="0" />
            <stop offset="100%" stopColor="#07111f" stopOpacity=".55" />
          </linearGradient>
          <filter id="island-blur-xl" x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur stdDeviation="28" />
          </filter>
          <filter id="island-blur-lg" x="-60%" y="-60%" width="220%" height="220%">
            <feGaussianBlur stdDeviation="14" />
          </filter>
          <filter id="island-blur-md" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="6" />
          </filter>
        </defs>

        <rect x="0" y="0" width="640" height="440" fill="url(#island-halo)" />
        <g className="island-aurora">
          <path d="M24 172 C118 52 232 140 338 68 C420 12 522 58 632 130" stroke="url(#island-aurora-a)" strokeWidth="42" strokeLinecap="round" filter="url(#island-blur-xl)" opacity=".74" />
          <path d="M82 248 C198 146 286 212 392 138 C468 84 554 96 622 160" stroke="url(#island-aurora-b)" strokeWidth="30" strokeLinecap="round" filter="url(#island-blur-xl)" opacity=".5" />
        </g>

        <g className="island-stars">
          {STARS.map(([x, y, r], index) => (
            <circle key={`${x}-${y}`} className={`island-star island-star--${index % 4}`} cx={x} cy={y} r={r} fill="#eaf7ff" />
          ))}
        </g>

        <g className="island-moon">
          <circle cx="536" cy="84" r="62" fill="#ffdda1" opacity=".16" filter="url(#island-blur-lg)" />
          <circle cx="536" cy="84" r="36" fill="url(#island-moon)" />
          <circle cx="550" cy="72" r="31" fill="#0b1b2f" />
          <circle cx="518" cy="96" r="4" fill="#e8b776" opacity=".28" />
        </g>

        <g className="island-cloud island-cloud--back" opacity=".7">
          <path d="M48 310 C76 284 120 296 132 274 C164 250 208 272 216 296 C248 280 284 300 286 320 L48 320 Z" fill="url(#island-cloud)" filter="url(#island-blur-md)" />
        </g>
        <g className="island-cloud island-cloud--right" opacity=".55">
          <path d="M474 170 C496 150 526 154 540 140 C568 120 610 138 612 164 L614 178 L468 178 Z" fill="url(#island-cloud)" filter="url(#island-blur-md)" />
        </g>

        <ellipse cx="344" cy="426" rx="160" ry="15" fill="#020912" opacity=".55" filter="url(#island-blur-lg)" />
        <g className="island-float">
          {/* far floating rocks */}
          <g opacity=".8">
            <path d="M104 214 L126 196 L150 208 L145 226 L122 238 L105 230 Z" fill="#1b314c" />
            <path d="M104 214 L126 196 L150 208 L128 220 Z" fill="#3f9f98" />
            <path d="M500 350 L518 338 L542 348 L536 365 L516 372 L503 364 Z" fill="#162b45" />
            <path d="M500 350 L518 338 L542 348 L520 356 Z" fill="#2f948f" />
          </g>

          {/* main island body */}
          <path d="M186 279 L320 306 L488 279 L490 302 L472 316 L458 350 L430 368 L408 389 L370 412 L334 425 L298 406 L274 384 L252 359 L242 322 L214 307 Z" fill="url(#island-cliff)" />
          <path d="M186 279 L252 305 L246 333 L282 369 L298 406 L274 384 L252 359 L242 322 L214 307 Z" fill="#13223a" opacity=".9" />
          <path d="M320 306 L488 279 L470 313 L438 325 L422 356 L380 381 L350 406 L334 425 L312 384 Z" fill="#294468" opacity=".64" />
          <path d="M252 305 L320 306 L350 406 L298 406 L282 369 L246 333 Z" fill="#1d3352" opacity=".8" />
          <path d="M320 306 L350 406 L370 412 L334 425 L312 384 Z" fill="#0f1b30" opacity=".8" />
          <path d="M214 307 L242 322 L252 359 M438 325 L458 350 M380 381 L408 389" stroke="#7aa1c9" strokeOpacity=".16" strokeWidth="1.5" />
          <path d="M334 405 L350 371 L366 350" stroke="#87b0d8" strokeOpacity=".12" strokeWidth="2" />
          <path d="M322 431 L334 419 L347 427 L362 415 L382 401" stroke="#66d6c2" strokeOpacity=".36" strokeWidth="1.4" />

          {/* grass top */}
          <path d="M156 234 L318 186 L520 234 L488 266 L320 293 L186 266 Z" fill="url(#island-grass-top)" />
          <path d="M186 266 L320 293 L320 306 L186 279 Z" fill="#1b9188" />
          <path d="M320 293 L488 266 L488 279 L320 306 Z" fill="#14716e" />
          <path d="M205 232 L318 198 L426 224 L320 254 Z" fill="#ffffff" fillOpacity=".1" />
          <path d="M156 234 L318 186 L520 234" stroke="#d8ffeb" strokeOpacity=".4" strokeWidth="2" strokeLinecap="round" />
          <path d="M236 246 L262 239 L278 247 L253 255 Z" fill="#1f988e" fillOpacity=".38" />
          <path d="M410 250 L446 240 L464 248 L429 259 Z" fill="#168a82" fillOpacity=".33" />
          <g stroke="#d7ffe7" strokeOpacity=".7" strokeWidth="1.7" strokeLinecap="round">
            <path d="M214 250 l3 -8 M221 253 l2 -6 M459 242 l3 -7 M467 245 l1 -5 M387 275 l2 -6 M393 277 l2 -5" />
          </g>

          {/* trees */}
          <g>
            <rect x="253" y="203" width="11" height="48" rx="2" fill="#4e372d" />
            <rect x="255" y="205" width="3" height="45" fill="#72513e" opacity=".7" />
            <rect x="232" y="170" width="31" height="30" rx="4" fill="url(#island-leaf-dark)" />
            <rect x="258" y="155" width="36" height="35" rx="5" fill="url(#island-leaf)" />
            <rect x="240" y="188" width="39" height="26" rx="4" fill="url(#island-leaf)" />
            <rect x="238" y="171" width="22" height="18" rx="3" fill="url(#island-leaf-dark)" />
            <rect x="266" y="160" width="13" height="5" rx="2" fill="#c7ffd9" opacity=".35" />
            <rect x="246" y="193" width="9" height="4" rx="2" fill="#c7ffd9" opacity=".25" />
            <rect x="264" y="209" width="38" height="26" rx="4" fill="#1f8b73" />
            <rect x="270" y="203" width="28" height="25" rx="4" fill="#36b68d" />
            <rect x="278" y="207" width="10" height="4" rx="2" fill="#c9ffde" opacity=".3" />
          </g>
          <g>
            <rect x="449" y="213" width="9" height="36" rx="2" fill="#49332b" />
            <rect x="432" y="189" width="25" height="24" rx="4" fill="url(#island-leaf-dark)" />
            <rect x="450" y="181" width="28" height="28" rx="5" fill="#2ca685" />
            <rect x="441" y="203" width="31" height="21" rx="4" fill="#248f75" />
            <rect x="456" y="186" width="10" height="4" rx="2" fill="#c7ffd9" opacity=".3" />
          </g>

          {/* little house */}
          <g>
            <ellipse cx="391" cy="258" rx="34" ry="8" fill="#062b2d" opacity=".4" />
            <rect x="368" y="226" width="47" height="30" rx="3" fill="url(#island-house)" />
            <rect x="372" y="230" width="6" height="26" fill="#8a6a52" opacity=".55" />
            <path d="M360 228 L390 202 L423 228 L416 233 L390 212 L369 233 Z" fill="url(#island-roof)" />
            <rect x="378" y="239" width="11" height="11" rx="2" fill="#ffe6a4" />
            <rect x="378" y="239" width="11" height="11" rx="2" fill="#ffd477" opacity=".35" filter="url(#island-blur-md)" />
            <path d="M383.5 237 V252 M376 244.5 H391" stroke="#9a6e4d" strokeWidth="1.5" />
            <rect x="396" y="240" width="13" height="16" rx="2" fill="#5e4537" />
            <rect x="413" y="218" width="5" height="14" fill="#6f5342" />
            <circle cx="415.5" cy="216" r="4" fill="#ffbf7a" opacity=".55" filter="url(#island-blur-md)" />
            <rect x="415" y="216" width="4" height="7" rx="1" fill="#ffd59d" />
          </g>

          {/* waterfall */}
          <path d="M324 292 C324 322 311 348 326 390 C329 398 333 404 338 408 C346 396 343 382 347 368 C353 342 351 320 350 292 Z" fill="url(#island-water)" />
          <path className="island-water-line" d="M333 296 C331 326 322 350 333 389" stroke="#ffffff" strokeOpacity=".7" strokeWidth="2" strokeLinecap="round" strokeDasharray="10 18" />
          <path className="island-water-line island-water-line--slow" d="M343 298 C345 326 338 350 342 380" stroke="#d3f8ff" strokeOpacity=".55" strokeWidth="1.4" strokeLinecap="round" strokeDasharray="7 16" />
          <ellipse cx="340" cy="411" rx="30" ry="9" fill="#9debff" opacity=".38" filter="url(#island-blur-md)" />
          <circle cx="318" cy="406" r="2.2" fill="#bff5ff" opacity=".8" className="island-particle island-particle--1" />
          <circle cx="358" cy="400" r="1.7" fill="#bff5ff" opacity=".65" className="island-particle island-particle--2" />

          {/* crystal */}
          <g className="island-crystal-group">
            <ellipse cx="303" cy="224" rx="38" ry="10" fill="var(--accent)" opacity=".22" filter="url(#island-blur-md)" />
            <circle cx="303" cy="150" r="60" fill="url(#island-crystal-glow)" />
            <path className="island-crystal-rays" d="M303 86 V104 M303 194 V212 M244 150 H260 M346 150 H362 M260 108 L272 120 M334 180 L346 192" stroke="#d6fff8" strokeOpacity=".55" strokeWidth="1.6" strokeLinecap="round" />
            <path d="M303 104 L326 146 L314 188 L303 199 L292 187 L280 146 Z" fill="url(#island-crystal)" />
            <path d="M303 104 L303 199 L292 187 L280 146 Z" fill="#ffffff" opacity=".26" />
            <path d="M303 104 L326 146 L303 199 Z" fill="var(--accent-2)" opacity=".28" />
            <path d="M280 146 L303 158 L326 146 M303 158 V199" stroke="#ffffff" strokeOpacity=".4" strokeWidth="1.2" />
            <ellipse cx="303" cy="199" rx="15" ry="4" fill="var(--accent)" opacity=".55" filter="url(#island-blur-md)" />
            <g className="island-particles">
              <circle cx="266" cy="156" r="2.3" fill="#c6fff7" />
              <circle cx="342" cy="136" r="1.8" fill="var(--accent)" />
              <circle cx="288" cy="104" r="1.4" fill="#ffffff" />
              <circle cx="324" cy="180" r="1.6" fill="#ffe5a9" />
              <circle cx="275" cy="190" r="1.2" fill="var(--accent-2)" />
            </g>
          </g>

          {/* lanterns and foreground details */}
          <g>
            <rect x="214" y="249" width="4" height="22" rx="1.5" fill="#5c4435" />
            <rect x="208" y="245" width="16" height="15" rx="3" fill="#ffdc9f" />
            <rect x="211" y="248" width="10" height="9" rx="2" fill="#ffe8b6" />
            <circle cx="216" cy="252" r="14" fill="#ffc96e" opacity=".3" filter="url(#island-blur-md)" />
            <rect x="470" y="252" width="4" height="20" rx="1.5" fill="#5c4435" />
            <rect x="465" y="247" width="13" height="13" rx="3" fill="#ffe0a7" />
            <circle cx="471" cy="253" r="12" fill="#ffc96e" opacity=".24" filter="url(#island-blur-md)" />
          </g>
          <g fill="#a4f5d1" opacity=".8">
            <circle cx="198" cy="284" r="1.4" /><circle cx="227" cy="290" r="1.1" /><circle cx="402" cy="287" r="1.2" />
            <circle cx="474" cy="292" r="1.3" /><circle cx="300" cy="301" r="1.2" /><circle cx="443" cy="302" r="1" />
          </g>
        </g>

        <g className="island-cloud island-cloud--front" opacity=".42">
          <path d="M386 390 C414 366 448 378 462 360 C494 340 532 358 540 380 C568 370 600 384 614 398 L386 404 Z" fill="url(#island-cloud)" filter="url(#island-blur-md)" />
        </g>
        <g className="island-fireflies">
          <circle cx="132" cy="286" r="2.2" fill="#9bffe0" opacity=".6" />
          <circle cx="494" cy="184" r="1.8" fill="#ffe1a1" opacity=".55" />
          <circle cx="591" cy="262" r="2" fill="#b9d7ff" opacity=".45" />
          <circle cx="76" cy="152" r="1.6" fill="#9bffe0" opacity=".5" />
        </g>
        <rect x="0" y="0" width="640" height="440" fill="url(#island-fade)" opacity=".3" />
      </svg>
    </div>
  );
}
