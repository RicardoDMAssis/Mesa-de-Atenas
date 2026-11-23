import { Volume2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, Select } from "../../components/ui";
import {
  canSpeak,
  DEFAULT_VOICE,
  listVoices,
  speak,
  useVoicePrefs,
  type VoiceOption,
  voiceLabel,
} from "./voice";

/** Voz do mascote: qual voz do aparelho, tom e velocidade (cada mascote guarda a sua). */
export function VoiceSettings({
  mascotId,
  name,
  sample,
}: {
  mascotId: string;
  name: string;
  /** Frase de exemplo (o bordão do mascote). */
  sample?: string;
}) {
  const prefs = useVoicePrefs((s) => s.byMascot[mascotId]) ?? DEFAULT_VOICE;
  const set = useVoicePrefs((s) => s.set);
  const [voices, setVoices] = useState<VoiceOption[] | null>(null);

  useEffect(() => {
    if (canSpeak()) void listVoices().then(setVoices);
  }, []);

  if (!canSpeak()) return null;
  const update = (values: Partial<typeof prefs>) => set(mascotId, values);
  const test = () =>
    void speak("exemplo-voz", `Oi! Eu sou ${name}. ${sample ?? "Vamos estudar juntos?"}`, {
      ...prefs,
    });
  // A voz escolhida pode não existir mais (outro aparelho, voz desinstalada).
  const missing = prefs.voice && voices && !voices.some((v) => v.id === prefs.voice);

  return (
    <fieldset className="grid gap-3 text-sm">
      <legend className="mb-1 font-medium">Voz de {name}</legend>
      <label className="grid gap-1.5" htmlFor="mascote-voz">
        <span className="text-muted">Voz</span>
        <Select
          id="mascote-voz"
          value={missing ? "" : (prefs.voice ?? "")}
          onChange={(e) => update({ voice: e.target.value || null })}
        >
          <option value="">Padrão do aparelho</option>
          {voices?.map((v, i) => (
            <option key={v.id} value={v.id}>
              {voiceLabel(v, i)}
            </option>
          ))}
        </Select>
        {voices && voices.length === 0 && (
          <span className="text-xs text-muted">
            Nenhuma voz em português instalada. No Android: Configurações › Gerenciamento geral ›
            Conversão de texto em voz › baixe as vozes do português.
          </span>
        )}
        {voices && voices.length > 0 && (
          <span className="text-xs text-muted">
            As vozes vêm do aparelho. No Android dá para baixar mais em Configurações ›
            Gerenciamento geral › Conversão de texto em voz.
          </span>
        )}
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <Slider
          id="mascote-tom"
          label="Tom"
          low="Grave"
          high="Agudo"
          value={prefs.pitch}
          onChange={(pitch) => update({ pitch })}
        />
        <Slider
          id="mascote-velocidade"
          label="Velocidade"
          low="Devagar"
          high="Rápido"
          value={prefs.rate}
          onChange={(rate) => update({ rate })}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={test}>
          <Volume2 size={16} aria-hidden />
          Ouvir {name}
        </Button>
        {(prefs.voice || prefs.pitch !== 1 || prefs.rate !== 1) && (
          <Button size="sm" variant="ghost" onClick={() => update({ ...DEFAULT_VOICE })}>
            Voz padrão
          </Button>
        )}
      </div>
    </fieldset>
  );
}

function Slider({
  id,
  label,
  low,
  high,
  value,
  onChange,
}: {
  id: string;
  label: string;
  low: string;
  high: string;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="grid gap-1" htmlFor={id}>
      <span className="text-muted">
        {label}: {value.toFixed(1).replace(".", ",")}×
      </span>
      <input
        id={id}
        type="range"
        min={0.5}
        max={2}
        step={0.1}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-[var(--accent)]"
      />
      <span className="flex justify-between text-xs text-muted" aria-hidden>
        <span>{low}</span>
        <span>{high}</span>
      </span>
    </label>
  );
}
