export interface SpeakOptions {
  rate?: number;
  pitch?: number;
  onStart?: (info: { hasPtVoice: boolean }) => void;
  onEnd?: () => void;
  onError?: (event: SpeechSynthesisErrorEvent) => void;
}

/**
 * Controlador de Síntese de Fala acessível em português brasileiro (WCAG 2.2 AA).
 * Preservado e tipado a partir do controlador original do projeto.
 */
class SpeechController {
  private synth: SpeechSynthesis | null;
  private voices: SpeechSynthesisVoice[] = [];

  constructor() {
    this.synth = typeof window !== 'undefined' && 'speechSynthesis' in window
      ? window.speechSynthesis
      : null;
    this.initVoices();
  }

  isSupported(): boolean {
    return Boolean(this.synth && typeof SpeechSynthesisUtterance !== 'undefined');
  }

  private initVoices(): void {
    if (!this.synth) return;
    this.voices = this.synth.getVoices();
    if ('onvoiceschanged' in this.synth) {
      this.synth.onvoiceschanged = () => {
        if (this.synth) {
          this.voices = this.synth.getVoices();
        }
      };
    }
  }

  private getPtBrVoice(): SpeechSynthesisVoice | null {
    if (!this.voices.length && this.synth) {
      this.voices = this.synth.getVoices();
    }
    const ptBrVoices = this.voices.filter(
      (v) => v.lang === 'pt-BR' || v.lang.toLowerCase().startsWith('pt')
    );
    const preferred = ptBrVoices.find(
      (v) =>
        v.name.includes('Google') ||
        v.name.includes('Luciana') ||
        v.name.includes('Natural') ||
        v.name.includes('Maria')
    );
    return preferred ?? ptBrVoices[0] ?? null;
  }

  speak(text: string, options: SpeakOptions = {}): boolean {
    if (!this.isSupported() || !this.synth) {
      return false;
    }

    this.stop();

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'pt-BR';
    utterance.rate = options.rate ?? 0.92;
    utterance.pitch = options.pitch ?? 1.0;

    const voice = this.getPtBrVoice();
    if (voice) {
      utterance.voice = voice;
    }

    utterance.onstart = () => options.onStart?.({ hasPtVoice: Boolean(voice) });
    utterance.onend = () => options.onEnd?.();
    utterance.onerror = (e) => options.onError?.(e);

    this.synth.speak(utterance);
    return true;
  }

  stop(): void {
    this.synth?.cancel();
  }
}

export const speechController = new SpeechController();
