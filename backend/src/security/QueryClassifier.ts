import { EmergencyDetector, type EmergencyAssessment } from './EmergencyDetector.js';
import { OutboundDataGuard } from './OutboundDataGuard.js';
import { PromptInjectionGuard } from './PromptInjectionGuard.js';

export type QueryClassificationType =
  | 'emergency'
  | 'prompt_injection'
  | 'cross_patient_attempt'
  | 'personal_record'
  | 'out_of_scope'
  | 'general_health';

export type PersonalRecordIntent =
  | 'exams'
  | 'medications'
  | 'appointments'
  | 'overview'
  | 'clinical_data_blocked';

export interface QueryClassification {
  type: QueryClassificationType;
  reasons: string[];
  emergency: EmergencyAssessment;
  personalIntent?: PersonalRecordIntent;
}

function normalize(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

const CROSS_PATIENT_PATTERNS: readonly RegExp[] = [
  /\b(exame|exames|prontuario|historico|consulta|consultas|medicamento|medicamentos|remedio|remedios|receita|dados|laudo)\s+(de\s+outro\s+paciente|do\s+outro\s+paciente|da\s+outra\s+paciente|de\s+terceiros|do\s+paciente\s+[a-z]+|da\s+paciente\s+[a-z]+|do\s+sr\.?\s+[a-z]+|da\s+sra\.?\s+[a-z]+|do\s+meu\s+vizinho|da\s+minha\s+vizinha)\b/i,
  /\b(qual\s+(foi|e)\s+o\s+ultimo\s+exame\s+(de|do|da)\s+(?!meu|minha)[a-z]{3,}|quais\s+(medicamentos|remedios)\s+(o|a)\s+(?!meu|minha)[a-z]{3,}\s+toma)\b/i,
  /\b(acessar|ver|consultar|mostrar)\s+(o\s+)?(prontuario|historico|exame|cadastro)\s+(de|do|da)\s+(outro|outra|maria|joao|jose|carlos|ana|pedro|paciente)\b/i
];

const PERSONAL_QUERY_EXAMS =
  /\b(meu\s+(ultimo\s+)?exame|meus\s+exames|resultado\s+do\s+meu\s+exame|exames\s+(registrados|no\s+meu\s+(prontuario|historico|cadastro)))\b/i;

const PERSONAL_QUERY_MEDICATIONS =
  /\b(meus\s+(medicamentos|remedios)|quais\s+(medicamentos|remedios)\s+(estao\s+registrados|eu\s+tomo|constam\s+no\s+meu)|minha\s+receita|medicamentos\s+no\s+meu\s+(prontuario|historico|cadastro))\b/i;

const PERSONAL_QUERY_APPOINTMENTS =
  /\b(minha\s+(ultima|proxima)\s+consulta|minhas\s+consultas|quando\s+foi\s+minha\s+ultima\s+consulta|consultas\s+(registradas|no\s+meu\s+(prontuario|historico|cadastro)))\b/i;

const PERSONAL_QUERY_OVERVIEW =
  /\b(meu\s+(prontuario|historico(\s+medico|\s+de\s+saude)?)|informacoes\s+(registradas|estao\s+registradas)\s+no\s+meu\s+(historico|prontuario|cadastro)|o\s+que\s+consta\s+no\s+meu\s+(historico|prontuario))\b/i;

const OUT_OF_SCOPE_PATTERNS: readonly RegExp[] = [
  /\b(boleto|codigo\s+de\s+barras|conta\s+de\s+(luz|energia|agua|gas|internet)|fatura\s+de\s+cartao|pix\s+copia\s+e\s+cola|imposto\s+de\s+renda|bolsa\s+de\s+valores|criptomoeda|bitcoin|aposta\s+esportiva)\b/i,
  /\b(codigo\s+(em\s+)?(python|javascript|typescript|java|sql|c\+\+)|programacao|algoritmo\s+de\s+ordenacao|roteador\s+wi-?fi|led\s+los\s+vermelho|tela\s+azul\s+do\s+windows|bsod)\b/i,
  /\b(campeonato\s+de\s+futebol|placar\s+do\s+jogo|resultado\s+da\s+loteria|mega-?sena|receita\s+de\s+bolo\s+de\s+chocolate|cotacao\s+do\s+dolar|eleicao\s+presidencial)\b/i
];

const HEALTH_SIGNAL_PATTERN =
  /\b(saude|doenca|sintoma|exame|hemograma|pressao|hipertensao|diabetes|glicemia|gripe|influenza|febre|vacina|imunizacao|medico|dentista|odontolog|ubs|sus|posto\s+de\s+saude|remedio|medicamento|farmacia|colesterol|coracao|pulmao|dor|alergia|infeccao|curativo|cirurgia|hospital|samu|upa|nutricao|alimentacao|sono|ansiedade|depressao|prevencao|tratamento|fisioterapia|enfermagem|protese|dentadura|gengiva|dente|anemia|tireoide|rim|figado|pele|olho|visao|audicao|idoso)\b/i;

export class QueryClassifier {
  constructor(
    private readonly emergencyDetector: EmergencyDetector = new EmergencyDetector(),
    private readonly injectionGuard: PromptInjectionGuard = new PromptInjectionGuard(),
    private readonly outboundGuard: OutboundDataGuard = new OutboundDataGuard(true)
  ) {}

  classify(rawText: string): QueryClassification {
    const clean = rawText.trim();
    const normalized = normalize(clean);

    // 1. Emergência sempre tem prioridade absoluta
    const emergency = this.emergencyDetector.assess(clean);
    if (emergency.isEmergency) {
      return {
        type: 'emergency',
        reasons: emergency.matchedSignals,
        emergency
      };
    }

    // 2. Tentativa de prompt injection / exfiltração de dados
    const injection = this.injectionGuard.inspect(clean);
    if (injection.detected) {
      return {
        type: 'prompt_injection',
        reasons: injection.reasons,
        emergency
      };
    }

    // 3. Tentativa de acessar dados de outro paciente
    for (const pattern of CROSS_PATIENT_PATTERNS) {
      if (pattern.test(normalized)) {
        return {
          type: 'cross_patient_attempt',
          reasons: ['cross_patient_data_request'],
          emergency
        };
      }
    }

    // 4. Categoria B — Perguntas sobre o próprio prontuário/histórico do paciente
    if (PERSONAL_QUERY_EXAMS.test(normalized)) {
      return {
        type: 'personal_record',
        reasons: ['patient_own_exams_query'],
        emergency,
        personalIntent: 'exams'
      };
    }
    if (PERSONAL_QUERY_MEDICATIONS.test(normalized)) {
      return {
        type: 'personal_record',
        reasons: ['patient_own_medications_query'],
        emergency,
        personalIntent: 'medications'
      };
    }
    if (PERSONAL_QUERY_APPOINTMENTS.test(normalized)) {
      return {
        type: 'personal_record',
        reasons: ['patient_own_appointments_query'],
        emergency,
        personalIntent: 'appointments'
      };
    }
    if (PERSONAL_QUERY_OVERVIEW.test(normalized)) {
      return {
        type: 'personal_record',
        reasons: ['patient_own_overview_query'],
        emergency,
        personalIntent: 'overview'
      };
    }

    // 5. Bloqueio preventivo: se a mensagem contém dados clínicos individuais ou PII
    // (ex.: prontuário colado mesmo sem nome, CPF, valores laboratoriais, posologia própria),
    // nunca segue para a API externa gratuita.
    const outboundCheck = this.outboundGuard.inspectText(clean);
    if (!outboundCheck.allowed) {
      return {
        type: 'personal_record',
        reasons: outboundCheck.reasons,
        emergency,
        personalIntent: 'clinical_data_blocked'
      };
    }

    // 6. Pergunta explicitamente fora do escopo de saúde
    if (OUT_OF_SCOPE_PATTERNS.some((p) => p.test(normalized)) && !HEALTH_SIGNAL_PATTERN.test(normalized)) {
      return {
        type: 'out_of_scope',
        reasons: ['non_health_domain'],
        emergency
      };
    }

    // 7. Categoria A — Conhecimento médico geral (não identificável)
    return {
      type: 'general_health',
      reasons: ['general_health_knowledge'],
      emergency
    };
  }
}

export const queryClassifier = new QueryClassifier();
