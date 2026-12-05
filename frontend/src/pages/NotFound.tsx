import { Button, PageTitle } from "../components/ui";

// Any address the app doesn't know (a typo, an old link). Without it the page was blank under the nav.
function NotFound() {
  return (
    <main className="page flex flex-col items-start gap-5">
      <PageTitle>Page not found</PageTitle>
      <Button to="/" variant="primary">
        Go to calendar
      </Button>
    </main>
  );
}

export default NotFound;
