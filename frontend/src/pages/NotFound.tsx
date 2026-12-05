import { Link } from "react-router";

// Any address the app doesn't know (a typo, an old link). Without it the page was blank under the nav.
function NotFound() {
  return (
    <main className="page flex max-w-2xl flex-col items-start gap-5">
      <h1 className="page-title">Page not found</h1>
      <Link to="/" className="btn btn-primary">
        Go to calendar
      </Link>
    </main>
  );
}

export default NotFound;
