import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// #1159: <html lang> and dir are decided in one place. A second writer would fight the
// provider, which applies a language only once its catalogue has loaded. The SSR default
// in src/app/layout.tsx is markup, not a client writer, so it does not match.
// shortcut: text match misses aliases (`const html = document.documentElement; html.lang =`),
// switch to an AST scan if one ever slips through review.
const SRC = join(process.cwd(), 'src');
const WRITER =
  /documentElement\s*\.\s*(lang|dir)\s*=(?!=)|\bdocument\s*\.\s*dir\s*=(?!=)|documentElement\s*\.\s*(setAttribute|toggleAttribute|removeAttribute)\(\s*['"`](lang|dir)['"`]/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return name === '__tests__' || name === '__mocks__' ? [] : sourceFiles(path);
    }
    return /\.(ts|tsx|js|jsx)$/.test(name) && !/\.(test|spec)\./.test(name) ? [path] : [];
  });
}

describe('html lang and dir writers (#1159)', () => {
  it('when I change language, html lang and dir are set by LanguageProvider only', () => {
    const writers = sourceFiles(SRC)
      .filter((file) => WRITER.test(readFileSync(file, 'utf8')))
      .map((file) => relative(process.cwd(), file));

    expect(writers).toEqual(['src/providers/LanguageProvider.tsx']);
  });
});
