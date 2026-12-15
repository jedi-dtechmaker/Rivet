import { DefaultSession } from 'next-auth';

declare module 'next-auth' {
  interface Session {
    user: DefaultSession['user'] & { id?: string; rivetUserId?: string; githubUsername?: string }
    accessToken?: string
  }
}
declare module 'next-auth/jwt' {
  interface JWT {
    accessToken?: string
    githubId?: string
    rivetUserId?: string
    githubUsername?: string
  }
}
