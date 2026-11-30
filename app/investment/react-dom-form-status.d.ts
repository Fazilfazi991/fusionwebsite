// This project does not install @types/react-dom; declare the hook used by the form.
declare module "react-dom" {
  export function useFormStatus(): { pending: boolean };
}
