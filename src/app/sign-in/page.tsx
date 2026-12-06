import type { Metadata } from 'next';
import { Logo } from '@/components/frame/Nav';
import { SignInForm } from '@/components/sign-in/SignInForm';
import { pageTitle } from '@/model/page-title';
import { serverSettings } from '@/server/settings';

// The page reads the settings the chart mounts, which do not exist at build time, so it renders on every request.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: pageTitle(['Sign in']) };

/**
 * The sign-in page, the one page that answers without a session: it reads nothing of the clusters, so it calls no
 * requireSession. Every other page sends a request without a session here. With login.type proxy, netatlas has no form:
 * a request reaches this page only when it came without a name netatlas can read, so the page says so and links to the
 * address the proxy answers on.
 */
export default function SignInPage() {
  const { login } = serverSettings();
  return (
    <main className="sign-in">
      <div className="dialog sign-in-card">
        <Logo />
        <h1 className="dialog-title">Sign in to netatlas</h1>
        {login.type === 'proxy' ? (
          <>
            <p>This netatlas takes who you are from the identity proxy in front of it, and this request reached it without a name it can read.</p>
            <a className="button button-primary" href={`${login.address}/`}>
              Open netatlas through the proxy
            </a>
          </>
        ) : (
          <SignInForm />
        )}
      </div>
    </main>
  );
}
