/** Marks an English phrase for translation where it is declared; show it later with tr(). */
export const msg = <T extends string>(text: T): T => text;
