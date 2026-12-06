import { Link, useNavigate } from 'react-router-dom'
import { Button, Logo } from '../components/ui'

export default function NotFound() {
  const nav = useNavigate()
  return (
    <div className="relative min-h-full grid place-items-center px-6">
      <div aria-hidden className="absolute inset-0 bg-grid opacity-60" />
      <Link to="/" className="absolute top-4 left-5">
        <Logo />
      </Link>
      <div className="relative text-center">
        <div className="font-mono text-[13px] text-accent-300">404</div>
        <h1 className="mt-3 font-serif text-[44px] md:text-[64px] leading-none">Page not found</h1>
        <p className="mt-2 text-fog-400 max-w-[42ch] mx-auto">
          The page you opened doesn’t exist. It may have moved, or the link is incomplete.
        </p>
        <div className="mt-7 flex gap-3 justify-center flex-wrap">
          <Button variant="agent" onClick={() => nav('/')}>
            Go home
          </Button>
          <Button onClick={() => nav('/projects')}>Open projects</Button>
        </div>
      </div>
    </div>
  )
}
