import Link from "next/link";
import { BrandLogo } from "@/components/brand-logo";

export default function AuthLayout({
  children
}: {
  children: React.ReactNode;
}) {
  return (
    <main className="flex flex-1 flex-col items-center justify-center px-4 py-12">
      <div className="mb-8 flex flex-col items-center gap-2">
        <Link href="/" className="flex items-center gap-3">
          <BrandLogo size={48} withName nameClass="text-xl font-bold" />
        </Link>
        <p className="text-sm text-muted">إدارة مشروعك المالية ببساطة</p>
      </div>
      <div className="w-full max-w-md">{children}</div>
    </main>
  );
}
