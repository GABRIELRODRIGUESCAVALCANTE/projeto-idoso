import type { IngestTextDocumentInput } from './RagService.js';

/**
 * Documentos educativos públicos de saúde para inicialização de desenvolvimento/homologação.
 * Conteúdo estritamente informativo e generalista (Categoria A), sem qualquer dado pessoal.
 * Antes de uso assistencial real, substituir/validar pela equipe clínica responsável.
 */
export const DEFAULT_PUBLIC_HEALTH_DOCUMENTS: readonly IngestTextDocumentInput[] = [
  {
    title: 'Guia Educativo sobre Hipertensão Arterial (Pressão Alta)',
    source: 'Resumo educativo baseado em diretrizes públicas do Ministério da Saúde / SUS',
    category: 'cardiovascular',
    version: '1.0.0',
    reviewedBy: 'Curadoria Educativa de Saúde (Exemplo)',
    reviewedAt: '2026-01-15T00:00:00.000Z',
    content:
      'A hipertensão arterial, conhecida popularmente como pressão alta, acontece quando a força do sangue contra as paredes das artérias permanece elevada de forma persistente. Muitas vezes ela não causa sintomas no dia a dia, por isso é importante aferir a pressão regularmente na Unidade Básica de Saúde (UBS) ou durante consultas médicas.\n\nHábitos que auxiliam na prevenção e no cuidado contínuo incluem reduzir o excesso de sal na alimentação, manter alimentação equilibrada, praticar atividade física orientada por profissional, evitar tabagismo e seguir corretamente o acompanhamento médico. Nunca interrompa ou altere medicamentos para pressão por conta própria.'
  },
  {
    title: 'Informações Gerais sobre Diabetes Mellitus',
    source: 'Resumo educativo baseado em diretrizes públicas do Ministério da Saúde / SUS',
    category: 'endocrinologia',
    version: '1.0.0',
    reviewedBy: 'Curadoria Educativa de Saúde (Exemplo)',
    reviewedAt: '2026-01-15T00:00:00.000Z',
    content:
      'O diabetes mellitus é uma condição crônica em que o corpo tem dificuldade para produzir insulina suficiente ou para utilizá-la adequadamente, fazendo com que o nível de glicose (açúcar) no sangue fique elevado.\n\nSinais gerais que merecem avaliação profissional incluem sede excessiva, vontade frequente de urinar, cansaço incomum e visão turva. O diagnóstico e o acompanhamento do diabetes devem ser feitos exclusivamente por profissional de saúde com base em exames laboratoriais e avaliação clínica.'
  },
  {
    title: 'Como Funciona o Exame de Hemograma Completo',
    source: 'Resumo educativo sobre exames laboratoriais — Atenção Primária SUS',
    category: 'exames',
    version: '1.0.0',
    reviewedBy: 'Curadoria Educativa de Saúde (Exemplo)',
    reviewedAt: '2026-01-15T00:00:00.000Z',
    content:
      'O hemograma completo é um exame de sangue muito utilizado na rotina médica para avaliar as principais células sanguíneas: os glóbulos vermelhos (hemácias e hemoglobina, que transportam oxigênio), os glóbulos brancos (leucócitos, ligados à defesa do organismo) e as plaquetas (importantes para a coagulação).\n\nEm geral, o preparo para o hemograma isolado segue a orientação do laboratório ou do pedido médico. Valores de referência podem variar entre laboratórios, idades e condições clínicas; por isso, apenas o médico ou profissional solicitante pode interpretar o resultado no contexto completo do paciente.'
  },
  {
    title: 'Gripe (Influenza) — Sintomas Gerais e Prevenção',
    source: 'Resumo educativo baseado em orientações públicas de vigilância em saúde / SUS',
    category: 'respiratoria',
    version: '1.0.0',
    reviewedBy: 'Curadoria Educativa de Saúde (Exemplo)',
    reviewedAt: '2026-01-15T00:00:00.000Z',
    content:
      'A gripe é uma infecção respiratória aguda causada pelo vírus Influenza. Os sintomas gerais mais frequentes incluem febre de início súbito, dor no corpo, dor de cabeça, cansaço, tosse e dor de garganta.\n\nA vacinação anual contra a gripe pelo SUS é a principal medida de prevenção contra formas graves, especialmente para pessoas idosas e grupos prioritários. Medidas simples como lavar as mãos com frequência, manter ambientes ventilados e descansar também ajudam. Procure atendimento de urgência se houver falta de ar, dor no peito ou piora intensa dos sintomas.'
  },
  {
    title: 'Vacinação da Pessoa Idosa e Caderneta de Saúde',
    source: 'Resumo educativo do Calendário Nacional de Vacinação — SUS',
    category: 'imunizacao',
    version: '1.0.0',
    reviewedBy: 'Curadoria Educativa de Saúde (Exemplo)',
    reviewedAt: '2026-01-15T00:00:00.000Z',
    content:
      'Manter a caderneta de vacinação atualizada na pessoa idosa ajuda a prevenir infecções graves e internações. As Unidades Básicas de Saúde (UBS) oferecem vacinas gratuitas conforme o calendário vigente, como vacina contra influenza (gripe), reforços contra difteria e tétano (dT), hepatite B e vacinas recomendadas em campanhas oficiais.\n\nSempre leve um documento de identificação e a caderneta de vacinação ao posto de saúde para que a equipe de enfermagem verifique quais doses estão indicadas para o seu caso.'
  }
];
