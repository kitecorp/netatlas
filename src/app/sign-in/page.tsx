import { Logo } from '@/components/frame/Nav';
import { SignInForm } from '@/components/sign-in/SignInForm';

/**
 * The sign-in page, the one page that answers without a session: it reads nothing of the clusters, so it calls no
 * requireSession. Every other page sends a request without a session here.
 */
export default function SignInPage() {
  return (
    <main className="sign-in">
      <div className="dialog sign-in-card">
        <Logo />
        <h1 className="dialog-title">Sign in to netatlas</h1>
        <SignInForm />
      </div>
    </main>
  );
}
