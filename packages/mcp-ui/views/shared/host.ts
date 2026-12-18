import {
  type App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

export type HostContext = ReturnType<App['getHostContext']>;

/** Takes on the host's theme, colours and fonts, so a view looks like the app around it. */
export function applyHostContext(context: HostContext): void {
  if (context?.theme) applyDocumentTheme(context.theme);
  if (context?.styles?.variables) applyHostStyleVariables(context.styles.variables);
  if (context?.styles?.css?.fonts) applyHostFonts(context.styles.css.fonts);
}
