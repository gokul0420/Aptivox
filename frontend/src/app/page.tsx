import { redirect } from "next/navigation";

// Middleware sends signed-in users to their role home; everyone else lands on /login.
export default function Home() {
  redirect("/login");
}
