interface Env {
  ARK_API_KEY: string;
}

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const fileId = context.params.id as string;

  if (!context.env.ARK_API_KEY) {
    return new Response('ARK_API_KEY not configured', { status: 500 });
  }

  try {
    const resp = await fetch(`https://ark.cn-beijing.volces.com/api/v3/files/${fileId}`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${context.env.ARK_API_KEY}`
      }
    });

    const data = await resp.json();
    return new Response(JSON.stringify(data), {
      headers: { 'Content-Type': 'application/json' }
    });
  } catch (error) {
    return new Response(JSON.stringify({ error: (error as Error).message }), { status: 500 });
  }
};
