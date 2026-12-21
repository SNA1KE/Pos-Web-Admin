import { KeepSignedIn } from "../keep-signed-in";

export default function DashboardLayout({ children }: LayoutProps<"/dashboard">) {
  return (
    <>
      <KeepSignedIn />
      {children}
    </>
  );
}
