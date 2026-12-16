export function onSubmit({ name, email, message }) {
  return { name: name.trim(), email: email.toLowerCase(), message: message.trim() }
}
