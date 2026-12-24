declare module 'nspell' {
  export type Speller = {
    correct(word: string): boolean;
    suggest(word: string): string[];
    personal(dictionary: string): Speller;
  };
  export default function nspell(aff: string, dic: string): Speller;
}

declare module '*?url&no-inline' {
  const url: string;
  export default url;
}
