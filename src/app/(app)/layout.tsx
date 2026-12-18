'use client';
import * as React from 'react';
import { VisitTicketHost } from '@/components/visit/VisitTicketHost';
import { StepReminder } from '@/components/visit/StepReminder';
import { KlairHost } from '@/components/klair/Klair';
import { StudioTheme } from '@/components/shared/StudioTheme';
import { StaffPayOverlay } from '@/components/shared/StaffPayOverlay';
import { IdleSignOut } from '@/components/shared/IdleSignOut';
import { HelpDesk } from '@/components/support/HelpDesk';
import { StaleCopyBanner } from '@/components/shared/StaleCopyBanner';
import { NewVersion } from '@/components/pwa/NewVersion';
import { SidebarProvider, SidebarInset } from '@/components/ui/sidebar';
import { AppSidebar } from '@/components/shared/AppSidebar';
import { AuthGuard } from '@/components/auth/AuthGuard';
import { AccessGate } from '@/components/auth/AccessGate';
import { ToolGate } from '@/components/shared/ToolGate';
import { TenantProvider } from '@/context/TenantContext';
import { PortalScope } from '@/components/shared/PortalScope';
import { LocationProvider } from '@/context/LocationContext';
import { usePathname } from 'next/navigation';
import { SettingsShell } from '@/components/settings/SettingsShell';
import { useInSettings } from '@/components/settings/settings-place';
import { SetupBar } from '@/components/settings/SetupGuide';
import { isSettingsPath } from '@/lib/settings-registry';
import { WayHomeBar, WayHomeProvider } from '@/components/shared/WayHome';

/**
 * IMPORTANT FINDING, not introduced by this change: TenantProvider was
 * never actually mounted anywhere in this codebase before this edit.
 * AuthGuard does its OWN independent owner/staff resolution inline
 * (ownerTenantQuery, staffDirectoryEntryRef) rather than consuming
 * TenantContext — the two systems compute overlapping things
 * (who owns/staffs which tenant) completely independently. TenantContext
 * existed as a real, well-written file with nothing rendering it; any
 * future call to useTenant() would have thrown "must be used within a
 * TenantProvider" regardless of anything to do with LocationProvider or
 * the booth-rental pages specifically.
 *
 * This is fixed here by mounting TenantProvider for real. It is NOT a
 * full fix for the duplication this reveals — AuthGuard's inline
 * isOwner/isStaff logic and TenantContext's role/selectedTenant logic
 * are now two parallel systems computing related things from the same
 * Firestore data. That consolidation (having AuthGuard read from
 * TenantContext instead of re-querying independently) is a separate,
 * deliberate refactor of AuthGuard itself — flagged here, not done as a
 * side effect of wiring in LocationProvider.
 */

/** The app's sidebar and the page. Settings has its own list on the left on a computer, in the sidebar's place
 *  (components/settings/SettingsShell); settings-place says which pages open inside it, and for whom. A page with no
 *  header of its own gets the menu button and Home on a phone or a tablet (components/shared/WayHome). */
function Framed({ children }: { children: React.ReactNode }) {
  const onSettingsPath = isSettingsPath(usePathname() || '');
  const inSettings = useInSettings();
  return (<>
    <div className={inSettings ? 'contents lg:hidden' : 'contents'}><AppSidebar /></div>
    <SidebarInset className="bg-background">
      <main id="main"><StaleCopyBanner /><WayHomeBar /><ToolGate>{onSettingsPath ? <SettingsShell nav={inSettings}>{children}</SettingsShell> : children}</ToolGate><React.Suspense fallback={null}><SetupBar /></React.Suspense></main>
    </SidebarInset>
  </>);
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isSubscriptionPage = pathname.startsWith('/subscriptions');
  const isBookingPage = pathname.startsWith('/book');
  // ClarityFlow HQ is running the PLATFORM, not a studio — its own full
  // screen (HqShell), without the studio sidebar.
  const isHq = pathname.startsWith('/admin');
  // Printed pieces (the refund envelope slip and note): the business's data, none of the app's chrome.
  const isPrintSheet = pathname.startsWith('/refunds/print/');

  // If on a public-facing page, render a simple layout without the app shell.
  // Neither TenantProvider nor LocationProvider are mounted here: public
  // pages (booking, subscriptions) are guest-facing and never call
  // useTenant() or useLocation() — adding either provider here would run
  // Firestore queries for every guest visit with no consumer to use them.
  if (isHq) {
    return (
      <AuthGuard>
        <a href="#main" className="skip-link">Skip to content</a>
        <div id="main"><StaleCopyBanner />{children}</div>
      </AuthGuard>
    );
  }

  if (isPrintSheet) {
    return (
      <AuthGuard>
        <TenantProvider><AccessGate><main id="main">{children}</main></AccessGate></TenantProvider>
      </AuthGuard>
    );
  }

  if (isSubscriptionPage || isBookingPage) {
    return (
      <AuthGuard>
        <a href="#main" className="skip-link">Skip to content</a>
        <div className="bg-muted/40">
          <main id="main"><StaleCopyBanner />{children}</main>
        </div>
      </AuthGuard>
    );
  }

  // For all other app routes: TenantProvider must be the outermost of the
  // two new providers, since LocationProvider's implementation calls
  // useTenant() internally — it has to render beneath TenantProvider, not
  // beside it. Both go inside AuthGuard: TenantProvider's own logic calls
  // useFirebase()/useUser() for the signed-in user, which is only
  // meaningful once AuthGuard has already let the request through.
  return (
    <AuthGuard>
      <a href="#main" className="skip-link">Skip to content</a>
      <TenantProvider>
       <AccessGate>
        <StudioTheme />
        <StaffPayOverlay />
        <IdleSignOut />
        <LocationProvider>
         <PortalScope>
          <SidebarProvider>
            <WayHomeProvider><Framed>{children}</Framed></WayHomeProvider>
            <HelpDesk />
            <NewVersion />
            <VisitTicketHost />
            <StepReminder />
            <KlairHost />
          </SidebarProvider>
         </PortalScope>
        </LocationProvider>
       </AccessGate>
      </TenantProvider>
    </AuthGuard>
  );
}
