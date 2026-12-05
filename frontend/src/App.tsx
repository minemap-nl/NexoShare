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
                            <Route path="/*" element={user ? <Dashboard user={user} token={token} logout={logout} /> : <Navigate to="/login" />} />
                        </Routes>
                    </UIProvider>
                </AppConfigProvider>
            </BrowserRouter>
        </MotionConfig>
    );
}

export default App;
