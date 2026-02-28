import { GoogleGenAI, Type } from "@google/genai";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || "" });

export async function analyzePythonCode(files: { name: string; content: string }[]) {
  const filesContext = files.map(f => `Archivo: ${f.name}\n\`\`\`python\n${f.content}\n\`\`\``).join('\n\n');

  const response = await ai.models.generateContent({
    model: "gemini-3.1-pro-preview",
    contents: `Analiza el siguiente proyecto Python compuesto por varios archivos y genera una implementación equivalente en React (TypeScript) con Tailwind CSS. 
    La aplicación debe ser moderna, minimalista y optimizada para móviles.
    
    Contexto del Proyecto:
    ${filesContext}
    
    Responde con un JSON que contenga:
    1. "explanation": Una breve explicación de cómo se ha estructurado el proyecto original y cómo se ha consolidado en la versión web.
    2. "reactCode": El código completo del componente React (un solo archivo consolidado si es posible, o la estructura principal).
    3. "dependencies": Una lista de paquetes npm adicionales necesarios.`,
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          explanation: { type: Type.STRING },
          reactCode: { type: Type.STRING },
          dependencies: {
            type: Type.ARRAY,
            items: { type: Type.STRING }
          }
        },
        required: ["explanation", "reactCode", "dependencies"]
      }
    }
  });

  return JSON.parse(response.text || "{}");
}
