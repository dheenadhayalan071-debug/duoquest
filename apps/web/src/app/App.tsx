import { lazy, Suspense } from 'react';
import { Route, Routes } from 'react-router-dom';
import { Layout } from '@/components/Layout';
import { PageLoader } from '@/components/ui';
import { ErrorBoundary } from './ErrorBoundary';
import { Providers } from './providers';

const Landing = lazy(() => import('@/features/rooms/Landing'));
const CreateRoom = lazy(() => import('@/features/rooms/CreateRoom'));
const JoinRoom = lazy(() => import('@/features/rooms/JoinRoom'));
const Lobby = lazy(() => import('@/features/rooms/Lobby'));
const Play = lazy(() => import('@/features/games/Play'));
const Recap = lazy(() => import('@/features/recap/Recap'));
const Studio = lazy(() => import('@/features/studio/Studio'));
const PackEditor = lazy(() => import('@/features/studio/PackEditor'));
const Settings = lazy(() => import('@/features/settings/Settings'));
const Admin = lazy(() => import('@/features/admin/Admin'));
const NotFound = lazy(() => import('@/features/rooms/NotFound'));

export function App() {
  return (
    <ErrorBoundary>
      <Providers>
        <Layout>
          <ErrorBoundary>
            <Suspense fallback={<PageLoader />}>
              <Routes>
                <Route path="/" element={<Landing />} />
                <Route path="/create" element={<CreateRoom />} />
                <Route path="/join" element={<JoinRoom />} />
                <Route path="/room/:roomId" element={<Lobby />} />
                <Route path="/play/:sessionId" element={<Play />} />
                <Route path="/recap/:sessionId" element={<Recap />} />
                <Route path="/studio" element={<Studio />} />
                <Route path="/studio/packs/:packId" element={<PackEditor />} />
                <Route path="/settings" element={<Settings />} />
                <Route path="/admin" element={<Admin />} />
                <Route path="*" element={<NotFound />} />
              </Routes>
            </Suspense>
          </ErrorBoundary>
        </Layout>
      </Providers>
    </ErrorBoundary>
  );
}
