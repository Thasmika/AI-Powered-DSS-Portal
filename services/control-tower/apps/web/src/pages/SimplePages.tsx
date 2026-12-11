import { Link } from 'react-router';

export function ForbiddenPage() {
  return (
    <section>
      <h1>Not allowed</h1>
      <p className="lead">Your account does not have permission to open this page.</p>
      <p>
        If you need it for your work, ask the DSS Manager. <Link to="/">Go to the home page</Link>
      </p>
    </section>
  );
}

export function NotFoundPage() {
  return (
    <section>
      <h1>Page not found</h1>
      <p className="lead">This address does not exist, or the item is not available to you.</p>
      <p>
        <Link to="/">Go to the home page</Link>
      </p>
    </section>
  );
}
