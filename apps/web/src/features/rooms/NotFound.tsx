import { Link } from 'react-router-dom';
import { Button } from '@/components/ui';

export default function NotFound() {
  return (
    <div className="py-20 text-center">
      <div className="text-5xl" aria-hidden>🗺️</div>
      <h1 className="mt-4 font-display text-3xl font-extrabold">This path doesn't exist</h1>
      <p className="mt-2 text-muted font-semibold">The room may have expired, or the link is incomplete.</p>
      <Link to="/" className="inline-block mt-6"><Button size="lg">Back to home</Button></Link>
    </div>
  );
}
