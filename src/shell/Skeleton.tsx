/** Notlar okunurken görünen boş düzen. Kısa süren açılışta hiç belirmez. */
export function Skeleton() {
  return (
    <div className="shell skeleton" data-sidebar="" aria-busy data-tauri-drag-region>
      <div className="skeleton-side">
        {[70, 52, 64, 40, 58].map((width) => (
          <span key={width} style={{ width: `${width}%` }} />
        ))}
      </div>
      <div className="paper">
        <div className="page">
          <span className="skeleton-title" />
          {[96, 88, 62].map((width) => (
            <span key={width} style={{ width: `${width}%` }} />
          ))}
        </div>
      </div>
    </div>
  );
}
