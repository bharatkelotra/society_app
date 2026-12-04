import { Children, ReactNode } from 'react';
import { Text as RNText, TextProps } from 'react-native';
import { t } from '../i18n';

const isPlain = (c: ReactNode): c is string | number => typeof c === 'string' || typeof c === 'number';

/**
 * Drop-in for React Native's Text that shows its text in the chosen language (D-096). Text made of plain strings and numbers
 * is translated as one sentence (so "Pay {month}" style entries match); anything with nested elements is translated piece by piece.
 */
export function Text({ children, ...props }: TextProps) {
  const list = Children.toArray(children);
  if (list.length > 0 && list.every(isPlain)) return <RNText {...props}>{t(list.join(''))}</RNText>;
  return <RNText {...props}>{Children.map(children, (c) => (typeof c === 'string' ? t(c) : c))}</RNText>;
}
