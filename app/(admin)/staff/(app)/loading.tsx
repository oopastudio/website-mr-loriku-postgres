// While a back-office page loads (orders, products, customers and the other lists): the page heading, a
// filter bar and table rows as quiet placeholders inside the shell (pre-production test 13 Dec, #12).
export default function StaffLoading() {
  return (
    <div className="adm-skel" role="status">
      <span className="adm-skel-sr">Loading…</span>
      <div className="adm-between" aria-hidden="true"><span className="adm-skel-bar is-title" /><span className="adm-skel-bar is-btn" /></div>
      <div className="adm-filters" aria-hidden="true"><span className="adm-skel-bar is-field" /><span className="adm-skel-bar is-btn" /></div>
      <div className="adm-skel-table" aria-hidden="true">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="adm-skel-row"><span className="adm-skel-bar" /><span className="adm-skel-bar" /><span className="adm-skel-bar" /><span className="adm-skel-bar" /></div>
        ))}
      </div>
    </div>
  );
}
