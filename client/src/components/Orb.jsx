// The glossy voice orb. state: idle | listening | processing | error
// idle = pink glass sphere, listening = glowing aqua sphere with a dark core, processing = shimmer sweep.
export default function Orb({ state = 'idle', size = 220, onClick, label, disabled, className = '' }) {
  const cls = `orb-wrap orb-${state} ${className}`;
  const inner = (<><span className="orb-glow" aria-hidden="true" /><span className="orb" aria-hidden="true"><span className="orb-sweep" /></span></>);
  const style = { '--orb': `${size}px` };
  return onClick
    ? <button type="button" className={cls} style={style} onClick={onClick} disabled={disabled} aria-label={label}>{inner}</button>
    : <span className={cls} style={style} aria-hidden="true">{inner}</span>;
}
