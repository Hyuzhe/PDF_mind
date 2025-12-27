interface Env {
  ARK_API_KEY: string;
}

export const onRequestPost: PagesFunction<Env> = async (context) => {
  try {
    const formData = await context.request.formData();
    const file = formData.get('file') as File;

    if (!file) {
      return new Response('No file uploaded', { status: 400 });
    }

    if (!context.env.ARK_API_KEY) {
      return new Response('ARK_API_KEY not configured', { status: 500 });
    }

    // Forward to Volcengine Ark Files API
    const arkFormData = new FormData();
    arkFormData.append('file', file);
    arkFormData.append('purpose', 'user_data');
    // Expire in 1 day (optional, default is 7 days but good to be explicit)
    // arkFormData.append('expire_at', Math.floor(Date.now() / 1000 + 86400).toString());

    const resp = await fetch('https://ark.cn-beijing.volces.com/api/v3/files', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${context.env.ARK_API_KEY}`
      },
      body: arkFormData
    });

    if (!resp.ok) {
      const errorText = await resp.text();
      console.error('Ark Upload Failed:', resp.status, errorText);
      return new Response(`Ark Upload Failed: ${errorText}`, { status: resp.status });
    }

    const data = await resp.json();
    return new Response(JSON.stringify(data), {
      headers: { 'Content-Type': 'application/json' }
    });

  } catch (error) {
    console.error('Ark Proxy Error:', error);
    return new Response(`Internal Error: ${(error as Error).message}`, { status: 500 });
  }
};
