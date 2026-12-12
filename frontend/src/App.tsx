import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { MotionConfig } from 'motion/react';
import { AppConfigProvider } from './context/AppConfigContext';
import { UIProvider } from './context/UIContext';
import { DemoBanner } from './components/layout/DemoBanner';
import { useAuth } from './hooks/useAuth';
import { Dashboard } from './pages/Dashboard';
import { DownloadPage } from './pages/DownloadPage';
import { ReverseRedirect } from './pages/ReverseRedirect';
import { EmbedUploadPage } from './pages/EmbedUploadPage';
import { LoginPage } from './pages/LoginPage';
import { PasswordResetPage } from './pages/PasswordResetPage';
import { ExtendPage } from './pages/ExtendPage';
import React, { lazy, Suspense } from 'react';

/**
 * Spike routes: Vite DEV, or builds with VITE_PREVIEW_SPIKE=1.
 * Gate with `if` (not ternary) so production builds DCE the dynamic imports —
 * keeps docx-preview / pptx-renderer out of the production asset graph.
 */
const spikeEnabled = import.meta.env.DEV || import.meta.env.VITE_PREVIEW_SPIKE === '1';
type SpikeLazy = React.LazyExoticComponent<React.ComponentType>;
let PreviewSpikePage: SpikeLazy | null = null;
let PreviewSpikeXlsxPage: SpikeLazy | null = null;
let PreviewSpikePptxPage: SpikeLazy | null = null;
if (spikeEnabled) {
    PreviewSpikePage = lazy(() => import('./preview-spike/PreviewSpikePage'));
    PreviewSpikeXlsxPage = lazy(() => import('./preview-spike/PreviewSpikeXlsxPage'));
    PreviewSpikePptxPage = lazy(() => import('./preview-spike/PreviewSpikePptxPage'));
}

function App() {
    const { user, token, login, logout, loading } = useAuth();
    if (loading) return <div className="bg-black min-h-screen" />;

    return (
        <MotionConfig reducedMotion="user">
            <BrowserRouter>
                <AppConfigProvider>
                    <UIProvider>
                        <DemoBanner />
                        <Routes>
                            <Route path="/s/:id" element={<DownloadPage />} />
                            <Route path="/r/:id" element={<ReverseRedirect />} />
                            <Route path="/embed/:id" element={<EmbedUploadPage />} />
                            <Route path="/extend/:token" element={<ExtendPage />} />
                            <Route path="/login" element={!user ? <LoginPage onLogin={login} /> : <Navigate to="/" />} />
                            <Route path="/reset-password" element={<PasswordResetPage />} />
                            {spikeEnabled && PreviewSpikePage && (
                                <Route
                                    path="/dev/preview-spike"
                                    element={
                                        <Suspense fallback={<div className="bg-black min-h-screen" />}>
                                            <PreviewSpikePage />
                                        </Suspense>
                                    }
                                />
                            )}
                            {spikeEnabled && PreviewSpikeXlsxPage && (
                                <Route
                                    path="/dev/preview-spike-xlsx"
                                    element={
                                        <Suspense fallback={<div className="bg-black min-h-screen" />}>
                                            <PreviewSpikeXlsxPage />
                                        </Suspense>
                                    }
                                />
                            )}
                            {spikeEnabled && PreviewSpikePptxPage && (
                                <Route
                                    path="/dev/preview-spike-pptx"
                                    element={
                                        <Suspense fallback={<div className="bg-black min-h-screen" />}>
                                            <PreviewSpikePptxPage />
                                        </Suspense>
                                    }
                                />
                            )}
                            <Route path="/*" element={user ? <Dashboard user={user} token={token} logout={logout} /> : <Navigate to="/login" />} />
                        </Routes>
                    </UIProvider>
                </AppConfigProvider>
            </BrowserRouter>
        </MotionConfig>
    );
}

export default App;
