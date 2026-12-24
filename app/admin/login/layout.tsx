/* Nested in the admin layout: AdminShell itself leaves the login page without menu */
export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
