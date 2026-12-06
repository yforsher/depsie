// Shown in place of a page while its data loads, so the page is never blank. Not a <main>: the
// page's main landmark is its content, which replaces this.
export function Loader({ label }: { label: string }) {
  return (
    <div className="loader-page">
      <div className="loader" role="status" aria-label={label} />
    </div>
  );
}
