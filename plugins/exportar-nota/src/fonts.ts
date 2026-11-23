/** Arquivos .ttf como "binary string" (o formato que o jsPDF guarda). */
export interface PdfFonts {
  regular: string;
  bold: string;
  italic: string;
  boldItalic: string;
  mono: string;
}

export const FONT_FILES: Record<keyof PdfFonts, string> = {
  regular: "DejaVuSans.ttf",
  bold: "DejaVuSans-Bold.ttf",
  italic: "DejaVuSans-Oblique.ttf",
  boldItalic: "DejaVuSans-BoldOblique.ttf",
  mono: "DejaVuSansMono.ttf",
};
