/** Media caption, or a description identifying the type and the sender. */
export function descricaoImagem(tipo: 'image' | 'sticker', legenda: string, remetente: string): string {
  return legenda.trim() || `${tipo === 'sticker' ? 'Figurinha' : 'Imagem'} de ${remetente}`;
}
