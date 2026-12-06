/** Access-токен только в памяти (frontend-architecture §11, FE-G2). Refresh — httpOnly cookie (в моке — эмуляция). */
let accessToken: string | null = null
export const tokenStore = {
  get: () => accessToken,
  set: (t: string | null) => { accessToken = t },
}
