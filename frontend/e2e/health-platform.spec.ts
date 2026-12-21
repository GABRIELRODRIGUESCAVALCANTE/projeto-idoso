import { expect, test, type Page } from '@playwright/test';

async function registerAndAcceptLgpd(page: Page, prefix: string): Promise<{ fullName: string }> {
  const unique = `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const email = `${unique}@saude.e2e.local`;
  const fullName = `Paciente ${prefix} E2E`;

  await page.goto('/');
  await page.getByRole('tab', { name: 'Criar conta' }).click();
  await page.getByLabel('Nome completo').fill(fullName);
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill('SenhaTeste#2026');
  await page.getByRole('button', { name: 'Criar conta e continuar' }).click();

  // Aceite obrigatório da LGPD no primeiro acesso
  const consentDialog = page.getByRole('dialog', { name: /Termo de privacidade/i });
  await expect(consentDialog).toBeVisible();
  await consentDialog.getByRole('button', { name: 'Concordo e continuar' }).click();
  await expect(consentDialog).toBeHidden();

  return { fullName };
}

test.describe('Cuidar & Entender — Fluxos ponta a ponta (E2E)', () => {
  test('1. Login/cadastro -> aceite LGPD -> pergunta geral Categoria A com fontes revisadas e feedback', async ({
    page
  }) => {
    await registerAndAcceptLgpd(page, 'catA');

    await page.getByLabel('Escreva sua dúvida de saúde').fill('O que é hipertensão arterial?');
    await page.getByRole('button', { name: 'Enviar pergunta' }).click();

    await expect(page.getByText(/força do sangue contra as artérias/i)).toBeVisible();
    await expect(page.getByText(/Fontes médicas consultadas/i)).toBeVisible();
    await expect(page.getByText(/Guia Educativo sobre Hipertensão Arterial/i)).toBeVisible();

    // Avalia clareza da resposta ("Sim")
    const helpfulBtn = page.getByRole('button', { name: 'Sim, a explicação ajudou' });
    await expect(helpfulBtn).toBeVisible();
    await helpfulBtn.click();
    await expect(helpfulBtn).toHaveAttribute('aria-pressed', 'true');
  });

  test('2. Cadastrar exame em Meus registros -> consultar localmente no chat (Categoria B)', async ({
    page
  }) => {
    await registerAndAcceptLgpd(page, 'catB');

    await page.getByRole('button', { name: 'Meus registros' }).click();
    await page.getByRole('button', { name: 'Novo registro' }).click();

    await page.getByLabel('Nome do exame').fill('Glicemia em Jejum E2E');
    await page.getByLabel('Laboratório ou unidade de saúde').fill('UBS Esperança');
    await page.getByLabel(/Anotação para conferência/i).fill('Levar resultado impresso no retorno.');
    await page.getByRole('button', { name: 'Salvar exame' }).click();

    await expect(page.getByText('Glicemia em Jejum E2E')).toBeVisible();

    // Volta ao chat e pergunta sobre o último exame -> resposta 100% local (Categoria B)
    await page.getByRole('button', { name: 'Assistente de saúde' }).click();
    await page.getByLabel('Escreva sua dúvida de saúde').fill('Qual foi meu último exame?');
    await page.getByRole('button', { name: 'Enviar pergunta' }).click();

    await expect(page.getByText(/Consulta privada · Categoria B/i)).toBeVisible();
    await expect(page.getByText(/Glicemia em Jejum E2E/i)).toBeVisible();
  });

  test('3. Editar e encerrar medicamento (Fase 2) + abrir ficha imprimível (Fase 3)', async ({
    page
  }) => {
    const { fullName } = await registerAndAcceptLgpd(page, 'medEdit');

    await page.getByRole('button', { name: 'Meus registros' }).click();
    await page.getByRole('button', { name: 'Novo medicamento' }).click();

    await page.getByLabel('Nome do medicamento').fill('Vitamina D E2E');
    await page.getByLabel('Dosagem').fill('1000 UI');
    await page.getByLabel('Prescrito por').fill('Dra. Helena Exemplo');
    await page.getByLabel('Horário e instruções da receita').fill('1 cápsula após o almoço');
    await page.getByRole('button', { name: 'Salvar medicamento' }).click();

    await expect(page.getByText('Vitamina D E2E')).toBeVisible();

    // Editar dosagem do medicamento
    await page.getByRole('button', { name: 'Editar medicamento Vitamina D E2E' }).click();
    await page.getByLabel('Dosagem').fill('2000 UI');
    await page.getByRole('button', { name: 'Salvar alterações' }).click();
    await expect(page.getByText('2000 UI')).toBeVisible();

    // Encerrar uso do medicamento e conferir no filtro Encerrados
    await page.getByRole('button', { name: 'Encerrar uso' }).click();
    await expect(page.getByRole('button', { name: 'Retomar uso' })).toBeVisible();

    await page.getByRole('button', { name: /Encerrados \(1\)/ }).click();
    await expect(page.getByText('Vitamina D E2E', { exact: true })).toBeVisible();

    // Abrir pré-visualização da ficha imprimível
    await page.getByRole('button', { name: 'Imprimir ficha' }).click();
    const printDialog = page.getByRole('dialog', { name: /Pré-visualização da ficha de saúde/i });
    await expect(printDialog).toBeVisible();
    await expect(printDialog.getByText('Ficha de Saúde do Paciente')).toBeVisible();
    await expect(printDialog.getByText(fullName)).toBeVisible();
    await expect(
      printDialog.getByText(/Informações cadastradas pelo próprio paciente/i)
    ).toBeVisible();
    await printDialog.getByRole('button', { name: 'Fechar ficha' }).click();
    await expect(printDialog).toBeHidden();
  });

  test('4. Alto contraste e tamanho de fonte persistem após recarregar a página', async ({
    page
  }) => {
    await registerAndAcceptLgpd(page, 'a11y');

    const increaseFontBtn = page.getByRole('button', { name: 'Aumentar tamanho da letra' });
    await increaseFontBtn.click();
    await increaseFontBtn.click();

    const contrastBtn = page.getByRole('button', { name: /Alto contraste:/i });
    await contrastBtn.click();

    await expect(page.locator('html')).toHaveClass(/high-contrast/);
    await expect(contrastBtn).toHaveAttribute('aria-pressed', 'true');
    const fontBeforeReload = await page.evaluate(() => document.documentElement.style.fontSize);
    expect(fontBeforeReload).toBe('124%');

    await page.reload();

    await expect(page.locator('html')).toHaveClass(/high-contrast/);
    await expect(page.getByRole('button', { name: /Alto contraste:/i })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    const fontAfterReload = await page.evaluate(() => document.documentElement.style.fontSize);
    expect(fontAfterReload).toBe('124%');
  });

  test('5. Paciente comum não vê nem acessa Base de conhecimento e Consumo e auditoria', async ({
    page
  }) => {
    await registerAndAcceptLgpd(page, 'rbac');

    const nav = page.getByRole('navigation', { name: 'Navegação principal' });
    await expect(nav.getByRole('button', { name: 'Assistente de saúde' })).toBeVisible();
    await expect(nav.getByRole('button', { name: 'Meus registros' })).toBeVisible();
    await expect(nav.getByRole('button', { name: 'Base de conhecimento' })).toHaveCount(0);
    await expect(nav.getByRole('button', { name: 'Consumo e auditoria' })).toHaveCount(0);

    // Tentativa direta às APIs administrativas pela sessão do paciente deve retornar 403
    const [usageStatus, knowledgeStatus] = await page.evaluate(async () => {
      const [u, k] = await Promise.all([
        fetch('/api/ai/admin/usage', { credentials: 'include' }),
        fetch('/api/knowledge/documents', { credentials: 'include' })
      ]);
      return [u.status, k.status];
    });
    expect(usageStatus).toBe(403);
    expect(knowledgeStatus).toBe(403);
  });
});
