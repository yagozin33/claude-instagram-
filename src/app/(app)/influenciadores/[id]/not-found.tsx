import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <div className="space-y-4 py-16 text-center">
      <p className="text-lg font-semibold">Perfil não encontrado</p>
      <p className="text-sm text-muted-foreground">Ele pode ter sido excluído.</p>
      <Button asChild variant="secondary">
        <Link href="/influenciadores">Voltar para influenciadores</Link>
      </Button>
    </div>
  );
}
