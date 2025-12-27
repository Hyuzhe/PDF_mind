interface Env {
  ARK_API_KEY: string;
}

export const onRequestPost: PagesFunction<Env> = async (context) => {
  try {
    const { fileId, prompt } = await context.request.json() as any;

    if (!fileId) {
      return new Response('Missing fileId', { status: 400 });
    }

    if (!context.env.ARK_API_KEY) {
      return new Response('ARK_API_KEY not configured', { status: 500 });
    }

    // Correcting payload structure based on user example and specific endpoint
    const arkPayload = {
      model: 'ep-20251221181626-cksvc', // User provided Endpoint ID
      input: [
        {
          role: 'user',
          content: [
            { type: 'input_file', file_id: fileId },
            { type: 'input_text', text: prompt || '请详细提取这篇文档的所有内容，包括文本、表格和图片描述。不要遗漏任何信息。' }
          ]
        }
      ]
    };

    const resp = await fetch('https://ark.cn-beijing.volces.com/api/v3/responses', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${context.env.ARK_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(arkPayload)
    });

    if (!resp.ok) {
      const errorText = await resp.text();
      console.error('Ark Chat Failed:', resp.status, errorText);
      return new Response(`Ark Chat Failed: ${errorText}`, { status: resp.status });
    }

    const data = await resp.json();
    return new Response(JSON.stringify(data), {
      headers: { 'Content-Type': 'application/json' }
    });

  } catch (error) {
    console.error('Ark Chat Error:', error);
    return new Response(`Internal Error: ${(error as Error).message}`, { status: 500 });
  }
};
