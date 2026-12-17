import { useRef, useState } from 'react';
import { useFeature, useGitLabSignIn, useSignIn } from '../features';

// A link-styled button that opens the privacy details in a native modal dialog, which handles
// focus, Esc and the backdrop itself.
export function PrivacyNote() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        className="link-button"
        onClick={() => {
          setOpen(true);
          dialog.current!.showModal();
        }}
      >
        How your data is handled
      </button>
      <dialog
        ref={dialog}
        className="privacy"
        aria-labelledby="privacy-title"
        onClose={() => setOpen(false)}
      >
        <h2 id="privacy-title">How your data is handled</h2>
        <ul>
          <li>
            Only what is listed under "What is sent" leaves your browser: your need, the framework,
            and the filtered dependency names and version ranges.
          </li>
          <li>
            Your package.json is read in your browser and is never sent. Private scopes and
            dependencies that are not from the npm registry are left out.
          </li>
          <li>
            The server passes what you send to an AI model through OpenRouter to build the report.
            The AI provider's own data policy applies there, so leave personal or confidential
            details out of the need.
          </li>
          {open && <StorageLine />}
          <li>
            The tokens and cost of each AI call are stored with its day (not the time) to enforce
            the daily limits and to know what the service costs, with your account when you are
            signed in and with the report when it is stored.
          </li>
          <li>
            The server logs and traces, which only the operator can read, keep report ids, times,
            tokens and cost for 30 days, to find slow or failed reports. They never hold the need,
            the dependencies or who you are.
          </li>
          <li>
            Anonymous usage counts are stored: page visits and reports with the time, country,
            framework, and success or error status. Unique visitors are counted per day with a hash
            of the IP and a salt that changes daily and is never stored, so visitors cannot be
            identified or followed across days. The IP address, the need, the dependencies and the
            report are never recorded. To limit reports without an account, the server holds the IP
            address in memory only, for up to 24 hours.
          </li>
          <li>
            Package data comes from public sources: npm, deps.dev, OSV.dev, GitHub and jsDelivr.
          </li>
          <li>
            The code is open source, so you can check all of this on{' '}
            <a href="https://github.com/yforsher/depsie" target="_blank" rel="noopener noreferrer">
              GitHub
            </a>
            .
          </li>
        </ul>
        <button type="button" onClick={() => dialog.current!.close()}>
          Close
        </button>
      </dialog>
    </>
  );
}

// Asks for the flags only while the note is open, so loading the form makes no extra request.
function StorageLine() {
  const reportLinks = useFeature('report-links');
  const signIn = useSignIn();
  const gitlab = useGitLabSignIn();
  const mcp = useFeature('mcp');
  const chat = useFeature('chat');
  const watch = useFeature('watch');
  return (
    <>
      <li>
        {reportLinks ? (
          <>
            Each report is stored with what you sent, and deleted 10 days after it was made, or 30
            days after it was made once you create a share link. Anyone with the link can open the
            report and delete it. Without a link, it is shown only on this page.
          </>
        ) : signIn ? (
          <>Without an account, no report is stored.</>
        ) : (
          <>Nothing you send and no report is stored on our server.</>
        )}
      </li>
      {signIn ? (
        <li>
          Signed in, your reports are stored with your account, private, and deleted 100 days after
          their latest version. You can share one with a link, which anyone can open read-only until
          you revoke it.{' '}
          {gitlab
            ? 'Signing in with GitHub or GitLab stores your name, login, avatar and email from there (one account when the verified email is the same),'
            : 'Signing in with GitHub stores your GitHub name, login, avatar and email,'}{' '}
          and sets a session cookie, which sign-in needs to work (plus a short-lived one while
          sign-in is under way); the {gitlab ? 'GitHub or GitLab' : 'GitHub'} access token and your
          IP address are not kept. Deleting your account deletes all of it, your reports included.
          Without an account there are no cookies.
          {mcp &&
            " API keys you create for MCP are stored only as a hash, can be revoked at any time and are deleted with your account. The names of packages your AI agent looks up through MCP appear in the server's traces of those lookups."}
          {chat &&
            " Chat messages are stored with their report and deleted with it and with your account. Do not paste a package.json or anything private into the chat. The names of packages the chat looks up appear in the server's traces of those lookups."}
          {watch &&
            " The watch keeps, for each report you watch, the facts it checks (each ranked package's version, vulnerabilities, deprecation and latest release date), what it found and dismissed, when it last checked, and a proposed version until you approve or dismiss it; all of it is deleted with the report and with your account. The names of packages it checks appear in the server's traces of those lookups."}
        </li>
      ) : (
        <li>There are no accounts and no cookies.</li>
      )}
    </>
  );
}
