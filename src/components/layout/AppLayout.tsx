import { useState, type ReactNode } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { LayoutGroup } from 'framer-motion'
import { isViewTransitionActive } from '@/lib/viewTransition'
import { Sidebar, MobileNav } from './Navigation'
import { ProfileChip } from './ProfileChip'

/** A view transition already animates the page in. Without one, the page rises on its own. */
function PageFrame({ children }: { children: ReactNode }) {
  const [quiet] = useState(isViewTransitionActive)
  return <div className={quiet ? 'page-settled' : 'page-in'}>{children}</div>
}

export function AppLayout() {
  const location = useLocation()

  return (
    <LayoutGroup id="app">
      <div className="app" data-bg="dots">
        <div className="bg-layer bg-dots" aria-hidden>
          <i />
          <i />
          <i />
        </div>
        <div className="bg-layer bg-glow" aria-hidden>
          <i className="glow-lav" />
          <i className="glow-pink" />
          <div className="glow-horizon">
            <i />
          </div>
        </div>
        <div className="body">
          <Sidebar />
          <main className="main">
            <PageFrame key={location.pathname}>
              <Outlet />
            </PageFrame>
          </main>
        </div>
        <MobileNav />
        <ProfileChip />
      </div>
    </LayoutGroup>
  )
}
