import { lazy, Suspense, useEffect } from 'react'
import { Route, Routes, useLocation } from 'react-router-dom'
import { AnimatePresence, MotionConfig } from 'framer-motion'
import { Toaster } from 'sonner'
import { useSession } from './lib/session'
import { Shutter } from './components/fx/motion'
import Landing from './pages/Landing'

const Projects = lazy(() => import('./pages/Projects'))
const Ingest = lazy(() => import('./pages/Ingest'))
const Montage = lazy(() => import('./pages/Montage'))
const Editor = lazy(() => import('./pages/Editor'))
const Exports = lazy(() => import('./pages/Exports'))
const Status = lazy(() => import('./pages/Status'))
const Settings = lazy(() => import('./pages/Settings'))
const Pricing = lazy(() => import('./pages/Pricing'))
const SignIn = lazy(() => import('./pages/SignIn'))
const Share = lazy(() => import('./pages/Share'))
const NotFound = lazy(() => import('./pages/NotFound'))

const Loading = () => (
  <div className="h-screen grid place-items-center">
    <span className="w-6 h-6 rounded-full border-2 border-ink-600 border-t-accent-400 animate-spin" />
  </div>
)
const wrap = (el: JSX.Element) => (
  <Shutter>
    <Suspense fallback={<Loading />}>{el}</Suspense>
  </Shutter>
)

export default function App() {
  const loc = useLocation()
  useEffect(() => {
    useSession.getState().init()
  }, [])
  return (
    <MotionConfig reducedMotion="user">
      <AnimatePresence
        mode="wait"
        onExitComplete={() => {
          ;(window as any).__lenis?.scrollTo(0, { immediate: true })
          window.scrollTo(0, 0)
        }}
      >
        <Routes location={loc} key={loc.pathname.startsWith('/editor') ? '/editor' : loc.pathname}>
          <Route path="/" element={wrap(<Landing />)} />
          <Route path="/pricing" element={wrap(<Pricing />)} />
          <Route path="/signin" element={wrap(<SignIn />)} />
          <Route path="/projects" element={wrap(<Projects />)} />
          <Route path="/exports" element={wrap(<Exports />)} />
          <Route path="/status" element={wrap(<Status />)} />
          <Route path="/settings" element={wrap(<Settings />)} />
          <Route path="/upload" element={wrap(<Ingest />)} />
          <Route path="/montage" element={wrap(<Montage />)} />
          <Route path="/montage/:id" element={wrap(<Montage />)} />
          <Route path="/editor" element={wrap(<Editor />)} />
          <Route path="/editor/:id" element={wrap(<Editor />)} />
          <Route path="/share/:id" element={wrap(<Share />)} />
          <Route path="*" element={wrap(<NotFound />)} />
        </Routes>
      </AnimatePresence>
      <Toaster
        theme="dark"
        position="top-center"
        offset={64}
        toastOptions={{
          style: {
            background: '#122327',
            border: '1px solid #2A444A',
            color: '#F3EADB',
            fontFamily: 'Geist, sans-serif',
            fontSize: 13.5,
            borderRadius: 6,
          },
        }}
      />
    </MotionConfig>
  )
}
