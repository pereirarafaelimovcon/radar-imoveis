// Dados de referência (cidades da região, bairros de Joinville, tipos, sinônimos).
// A lista de bairros é uma referência para normalização; confira periodicamente com a Prefeitura de Joinville.
export const CIDADES = ['Joinville', 'Araquari', 'São Francisco do Sul', 'Barra Velha', 'Guaramirim',
  'Jaraguá do Sul', 'Garuva', 'Itapoá', 'Balneário Barra do Sul', 'Campo Alegre', 'São Bento do Sul',
  'Balneário Piçarras', 'Penha', 'Schroeder', 'Corupá', 'São João do Itaperiú'];

export const BAIRROS_JOINVILLE = ['Adhemar Garcia', 'América', 'Anita Garibaldi', 'Atiradores', 'Aventureiro',
  'Boa Vista', 'Boehmerwald', 'Bom Retiro', 'Bucarein', 'Centro', 'Comasa', 'Costa e Silva', 'Dona Francisca',
  'Espinheiros', 'Fátima', 'Floresta', 'Glória', 'Guanabara', 'Iririú', 'Itaum', 'Itinga', 'Jardim Iririú',
  'Jardim Paraíso', 'Jardim Sofia', 'Jarivatuba', 'João Costa', 'Morro do Meio', 'Nova Brasília',
  'Paranaguamirim', 'Parque Guarani', 'Petrópolis', 'Pirabeiraba', 'Profipo', 'Rio Bonito', 'Saguaçu',
  'Santa Catarina', 'Santo Antônio', 'São Marcos', 'Ulysses Guimarães', 'Vila Cubatão', 'Vila Nova',
  'Zona Industrial Norte', 'Zona Industrial Tupy', 'Morro do Amaral'];

// ordem importa: termos mais específicos primeiro
export const TIPOS = [
  ['chacara', ['chacara', 'chácara', 'sitio', 'sítio', 'fazenda', 'rural']],
  ['galpao', ['galpao', 'galpão', 'barracao', 'barracão', 'deposito', 'depósito', 'armazem', 'armazém', 'pavilhao']],
  ['sala', ['sala comercial', 'conjunto comercial', 'sala/conjunto', 'sala/escritorio', 'escritorio', 'sala ']],
  ['terreno', ['terreno', 'lote', 'loteamento', 'area ']],
  ['sobrado', ['sobrado', 'geminado', 'duplex casa', 'casa geminada']],
  ['apartamento', ['apartamento', 'apto', 'cobertura', 'flat', 'studio', 'estudio', 'kitnet', 'loft', 'garden', 'giardino']],
  ['comercial', ['comercial', 'loja', 'ponto comercial', 'predio', 'prédio', 'edificio inteiro', 'imovel comercial']],
  ['casa', ['casa', 'residencia', 'residência', 'terrea', 'térrea', 'bangalo']],
];

export const SINONIMOS = {
  edicula: ['edicula'], piscina: ['piscina'], churrasqueira: ['churrasqueira', 'espaco gourmet'],
  permuta: ['permuta', 'aceita troca', 'estuda permuta', 'aceita imovel'],
  financiavel: ['financiamento', 'financiavel', 'aceita financiamento', 'averbad', 'fgts', 'minha casa minha vida'],
  mobiliado: ['mobiliad', 'semimobiliad', 'semi mobiliad', 'semi-mobiliad'],
  esquina: ['esquina'], aclive: ['aclive'], plano: ['plano', 'terreno plano'],
};
