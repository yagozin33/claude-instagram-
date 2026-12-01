import { redirect } from "next/navigation";

/** Por enquanto, Mensagens = modelos. A fila de revisão e contato chega na Etapa D. */
export default function MessagesPage() {
  redirect("/mensagens/modelos");
}
