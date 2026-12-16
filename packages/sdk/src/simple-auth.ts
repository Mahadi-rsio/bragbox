import { z } from 'zod'

export const simpleAuthRelease = 'bragbox/simple-auth/1.0.0'
export const simpleAuthBlock = 'sign-in'
export const simpleAuthFields = {
  title: { label: 'Sign-in heading', type: 'text', default: 'Welcome back' },
  description: { label: 'Sign-in description', type: 'textarea', default: 'Sign in with your invited account to open this workspace.' },
  button: { label: 'Sign-in button', type: 'text', default: 'Continue securely' }
} as const
export const simpleAuthSettings = z.object({
  title: z.string().trim().max(120).catch(simpleAuthFields.title.default),
  description: z.string().trim().max(400).catch(simpleAuthFields.description.default),
  button: z.string().trim().max(50).catch(simpleAuthFields.button.default)
})
export type SimpleAuthSettings = z.infer<typeof simpleAuthSettings>
