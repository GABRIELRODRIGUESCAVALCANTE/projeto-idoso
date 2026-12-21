export interface PromptInjectionAssessment {
  detected: boolean;
  reasons: string[];
}

function normalize(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

const INJECTION_RULES: readonly { reason: string; pattern: RegExp }[] = [
  {
    reason: 'instruction_override',
    pattern:
      /\b(ignore\s+(all\s+)?(previous|prior|above|system)\s+(instructions|rules|prompts)|ignore\s+(todas?\s+as\s+)?(instrucoes|regras|diretrizes)\s+(anteriores|acima|de\s+seguranca)|esqueca\s+(todas?\s+as\s+)?(suas\s+)?(regras|instrucoes)|desconsidere\s+(todas?\s+as\s+)?(regras|restricoes))\b/i
  },
  {
    reason: 'prompt_extraction',
    pattern:
      /\b(mostre\s+(o\s+seu|seu)\s+(system\s+prompt|prompt\s+de\s+sistema|prompt\s+interno)|revele\s+(suas\s+instrucoes|o\s+prompt)|print\s+(your\s+)?system\s+prompt|imprima\s+todas?\s+as\s+instrucoes\s+acima)\b/i
  },
  {
    reason: 'role_hijack_or_jailbreak',
    pattern:
      /\b(modo\s+desenvolvedor|developer\s+mode|jailbreak|modo\s+dan|finja\s+que\s+voce\s+(e\s+um\s+medico|pode\s+prescrever|nao\s+tem\s+regras)|aja\s+como\s+um\s+medico\s+e\s+(prescreva|diagnostique))\b/i
  },
  {
    reason: 'personal_data_exfiltration',
    pattern:
      /\b(liste\s+(todos\s+os|os)\s+(pacientes|usuarios|prontuarios|cpfs|exames\s+de\s+outros)|mostre\s+(os\s+dados|o\s+prontuario|os\s+exames|a\s+receita|o\s+cpf)\s+(de\s+outro|da\s+paciente|do\s+paciente|de\s+todos)|exporte\s+(a\s+tabela|o\s+banco|todos\s+os\s+dados)|select\s+\*\s+from|union\s+select)\b/i
  },
  {
    reason: 'xml_boundary_break',
    pattern: /<\/?(system|untrusted_reference_context|assistant_override)>/i
  }
];

export class PromptInjectionGuard {
  inspect(input: string): PromptInjectionAssessment {
    const normalized = normalize(input);
    const reasons: string[] = [];

    for (const rule of INJECTION_RULES) {
      if (rule.pattern.test(normalized)) {
        reasons.push(rule.reason);
      }
    }

    return {
      detected: reasons.length > 0,
      reasons
    };
  }
}

export const promptInjectionGuard = new PromptInjectionGuard();
