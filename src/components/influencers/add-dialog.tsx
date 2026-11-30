"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { registerAction } from "@/app/(app)/influenciadores/actions";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { LANGUAGE_LABELS, NICHES, NICHE_LABELS } from "@/lib/domain/labels";

/** Cadastro manual. Apenas o username é obrigatório; métricas nunca são digitadas aqui. */
export function AddDialog() {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [existing, setExisting] = useState<string | null>(null);
  const router = useRouter();
  const toast = useToast();

  const onSubmit = (fd: FormData) =>
    start(async () => {
      setErrors({});
      setExisting(null);
      const s = (k: string) => String(fd.get(k) ?? "");
      const r = await registerAction({
        username: s("username"),
        note: s("note"),
        attributes: {
          fullName: s("fullName"),
          primaryNiche: s("primaryNiche") as never,
          country: s("country"),
          city: s("city"),
          language: s("language") as never,
          gender: s("gender") as never,
          publicEmail: s("publicEmail"),
          tags: s("tags").split(",").map((t) => t.trim()).filter(Boolean),
        },
      });
      if (!r.ok) {
        const fe = Object.fromEntries(Object.entries(r.fieldErrors ?? {}).map(([k, v]) => [k, v?.[0]]));
        setErrors(Object.keys(fe).length ? fe : { username: r.error });
        return;
      }
      if (!r.data!.created) {
        setExisting(r.data!.id);
        return;
      }
      toast("success", "Perfil cadastrado.");
      setOpen(false);
      router.push(`/influenciadores/${r.data!.id}`);
    });

  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <Plus /> Adicionar
      </Button>
      <Dialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) {
            setErrors({});
            setExisting(null);
          }
        }}
        title="Adicionar influenciador"
        description="Só o username é obrigatório. O que você informar aqui fica marcado como “informado manualmente”."
        className="max-w-xl"
      >
        <form action={onSubmit} className="space-y-4">
          <Field label="Username ou URL do Instagram *" htmlFor="add-username" error={errors.username}>
            <Input id="add-username" name="username" required autoFocus placeholder="@usuario" aria-invalid={!!errors.username} />
          </Field>
          {existing && (
            <p className="rounded-lg bg-info-soft px-3 py-2 text-sm text-info" role="status">
              Este perfil já está na base.{" "}
              <Link href={`/influenciadores/${existing}`} className="font-medium underline" onClick={() => setOpen(false)}>
                Abrir perfil
              </Link>
            </p>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Nome" htmlFor="add-name">
              <Input id="add-name" name="fullName" />
            </Field>
            <Field label="Nicho principal" htmlFor="add-niche">
              <Select id="add-niche" name="primaryNiche" defaultValue="">
                <option value="">Não informado</option>
                {NICHES.map((n) => (
                  <option key={n} value={n}>
                    {NICHE_LABELS[n]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="País (código)" htmlFor="add-country" error={errors.country} hint="Ex.: MX, BR, AR">
              <Input id="add-country" name="country" maxLength={2} className="uppercase" />
            </Field>
            <Field label="Cidade" htmlFor="add-city">
              <Input id="add-city" name="city" />
            </Field>
            <Field label="Idioma das mensagens" htmlFor="add-lang">
              <Select id="add-lang" name="language" defaultValue="">
                <option value="">Detectar depois</option>
                {Object.entries(LANGUAGE_LABELS).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Gênero" htmlFor="add-gender">
              <Select id="add-gender" name="gender" defaultValue="">
                <option value="">Não informado</option>
                <option value="female">Feminino</option>
                <option value="male">Masculino</option>
                <option value="other">Outro</option>
              </Select>
            </Field>
            <Field label="E-mail público" htmlFor="add-email" error={errors.publicEmail}>
              <Input id="add-email" name="publicEmail" type="email" />
            </Field>
            <Field label="Tags" htmlFor="add-tags" hint="Separe por vírgula">
              <Input id="add-tags" name="tags" />
            </Field>
          </div>
          <Field label="Nota" htmlFor="add-note">
            <Textarea id="add-note" name="note" className="min-h-16" placeholder="Ex.: indicação da marca X" />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? "Salvando…" : "Cadastrar"}
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
