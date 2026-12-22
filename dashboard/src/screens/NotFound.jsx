import { Card, EmptyState } from '../components/ui.jsx';
import { HomeIcon } from '../components/Icons.jsx';

export default function NotFound() {
  return (
    <Card>
      <EmptyState
        icon={<HomeIcon size={22} />}
        title="Page not found"
        message="This dashboard page does not exist. Use the navigation to return to a real screen."
        action={<a href="#/" className="btn btn-primary btn-sm">Back to overview</a>}
      />
    </Card>
  );
}
