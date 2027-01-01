import { Box, Layers3, PackageOpen } from 'lucide-react';
import type { InstanceRecord } from '../types';
import { ProjectIcon } from './ProjectIcon';

export function InstanceGlyph({ instance, size = 48 }: { instance: InstanceRecord; size?: number }) {
  if (instance.icon) {
    return (
      <ProjectIcon
        src={instance.icon}
        title={instance.name}
        size={size}
        radius={Math.round(size * 0.3)}
        className="instance-glyph-image"
        fallback={<PackageOpen size={Math.round(size * 0.46)} />}
      />
    );
  }
  return (
    <span
      className={`instance-glyph tone-${instance.loader}`}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.3) }}
      aria-hidden="true"
    >
      {instance.loader === 'vanilla'
        ? <Box size={Math.round(size * 0.48)} strokeWidth={1.8} />
        : <Layers3 size={Math.round(size * 0.48)} strokeWidth={1.8} />}
      <i className="instance-glyph__shine" />
    </span>
  );
}
