// GitHub's side of "Set up GitHub" and the login, for the tests and the fake Sink: `fetch` that answers GitHub's
// addresses itself and passes everything else on.
export const FAKE_GITHUB_APP = {
  client_id: 'fake-client',
  client_secret: 'fake-app-secret',
  slug: 'sink-fake',
  pem: '-----BEGIN RSA PRIVATE KEY----- fake-private-key',
  webhook_secret: null,
};

export function fakeGitHubFetch(others: typeof fetch): typeof fetch {
  return async (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    if (url === 'https://api.github.com/app-manifests/good-code/conversions')
      return Response.json(FAKE_GITHUB_APP, { status: 201 });
    if (url.startsWith('https://api.github.com/app-manifests/'))
      return Response.json({ message: 'Not Found' }, { status: 404 });
    if (url === 'https://github.com/login/oauth/access_token')
      return Response.json({ access_token: 'fake-token' });
    if (url === 'https://api.github.com/user') return Response.json({ login: 'fake-user' });
    return others(input, init);
  };
}
