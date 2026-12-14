import { useTheme } from '@mui/material/styles';
import { CellarTokens, cellarTokens } from './tokens';

/** Cellar tokens for the current Headlamp theme (light or dark). */
export function useTokens(): CellarTokens {
  return cellarTokens(useTheme());
}
