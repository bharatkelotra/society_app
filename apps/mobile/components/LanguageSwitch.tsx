import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { getLang, Lang, onLangChange, setLang } from '../i18n';
import { Chip } from './ui';

/** English / हिन्दी choice, remembered on this phone. The labels are the same in both languages on purpose. */
export function LanguageSwitch() {
  const [lang, setL] = useState<Lang>(getLang());
  useEffect(() => onLangChange(() => setL(getLang())), []);
  return (
    <View style={{ flexDirection: 'row' }}>
      <Chip label="English" selected={lang === 'en'} onPress={() => void setLang('en')} />
      <Chip label="हिन्दी" selected={lang === 'hi'} onPress={() => void setLang('hi')} />
    </View>
  );
}
