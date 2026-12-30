import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BriefForm } from "./brief-form";

const { push, createBrief } = vi.hoisted(() => ({
  push: vi.fn(),
  createBrief: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

vi.mock("../api/briefs-api", async (importOriginal) => {
  const original = await importOriginal<typeof import("../api/briefs-api")>();
  return { ...original, createBrief };
});

describe("BriefForm", () => {
  beforeEach(() => {
    push.mockReset();
    createBrief.mockReset();
  });

  it("exibe os erros dos contratos sem chamar a API", async () => {
    render(<BriefForm />);

    fireEvent.submit(screen.getByRole("button", { name: "Analisar briefing" }).closest("form")!);

    expect(await screen.findByText("Informe um título.")).toBeVisible();
    expect(screen.getByText("Informe o briefing.")).toBeVisible();
    expect(screen.getByLabelText("Título")).toHaveAttribute("aria-invalid", "true");
    expect(createBrief).not.toHaveBeenCalled();
  });

  it("envia dados válidos e navega para a análise criada", async () => {
    const user = userEvent.setup();
    createBrief.mockResolvedValue({ id: "brief-123", status: "PENDING" });
    render(<BriefForm />);

    await user.type(screen.getByLabelText("Título"), "Campanha de lançamento");
    await user.type(
      screen.getByLabelText("Briefing"),
      "Lançar o novo produto para pequenas empresas.",
    );
    await user.click(screen.getByRole("button", { name: "Analisar briefing" }));

    await waitFor(() =>
      expect(createBrief).toHaveBeenCalledWith({
        title: "Campanha de lançamento",
        brief: "Lançar o novo produto para pequenas empresas.",
      }),
    );
    expect(push).toHaveBeenCalledWith("/briefs/brief-123");
  });

  it("informa falha e permite uma nova tentativa", async () => {
    const user = userEvent.setup();
    createBrief.mockRejectedValue(new Error("network error"));
    render(<BriefForm />);

    await user.type(screen.getByLabelText("Título"), "Campanha");
    await user.type(screen.getByLabelText("Briefing"), "Contexto do projeto");
    await user.click(screen.getByRole("button", { name: "Analisar briefing" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Não foi possível criar a análise. Verifique a conexão e tente novamente.",
    );
    expect(screen.getByRole("button", { name: "Analisar briefing" })).toBeEnabled();
    expect(push).not.toHaveBeenCalled();
  });
});
