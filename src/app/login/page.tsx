import type { Metadata } from "next";
import { LoginForm } from "@/components/auth/login-form";
import { getPlatformName } from "@/lib/env";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  return { title: `Entrar — ${getPlatformName()}` };
}

export default function LoginPage() {
  return <LoginForm platformName={getPlatformName()} />;
}
