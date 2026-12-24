export class UserService {
  constructor(private readonly api: any, private readonly http: any) {}
  load(id: string) {
    return this.api.get(id);
  }
  fetch(id: string) {
    return this.http.get(`/api/users/${id}`);
  }
}
