import wclLogo from '../assets/wcl-logo.png';

export function Logo({ size = 40 }: { size?: number }) {
  return (
    <div className="brand-mark" style={{ width: size, height: size }} aria-hidden="true">
      <img src={wclLogo} alt="" draggable={false} />
    </div>
  );
}
