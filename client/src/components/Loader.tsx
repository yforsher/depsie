import { useId } from 'react';

// Shown in place of a page while its data loads, so the page is never blank, or over a page while
// an action runs, with a caption saying what it waits for. Not a <main>: the page's main landmark
// is its content, which replaces this. Over a page, a scrim keeps the page from showing through
// and from taking clicks while the action runs; the status points to the caption, so screen
// readers read it too.
export function Loader({ label, caption }: { label: string; caption?: string }) {
  const captionId = useId();
  return (
    <div className={caption ? 'loader-page loader-page-action' : 'loader-page'}>
      <div
        className="loader"
        role="status"
        aria-label={label}
        aria-describedby={caption && captionId}
      />
      {caption && (
        <p id={captionId} className="loader-caption">
          {caption}
        </p>
      )}
    </div>
  );
}
