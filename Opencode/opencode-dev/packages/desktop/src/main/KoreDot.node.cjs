class KoreDot {
  description = {
    displayName: "Kore Dot",
    name: "koreDot",
    group: ["output"],
    version: 1,
    description: "Cria tarefas, eventos e notas no Dot deste computador",
    defaults: { name: "Kore Dot", color: "#48cda6" },
    inputs: ["main"],
    outputs: ["main"],
    properties: [
      {
        displayName: "Destino",
        name: "kind",
        type: "options",
        default: "task",
        options: [
          { name: "Tarefa", value: "task" },
          { name: "Nota", value: "note" },
          { name: "Evento", value: "event" },
        ],
      },
      { displayName: "Texto", name: "text", type: "string", default: "", required: true },
      {
        displayName: "Data",
        name: "date",
        type: "dateTime",
        default: "",
        displayOptions: { show: { kind: ["task", "event"] } },
      },
    ],
  }
  async execute() {
    const output = []
    const items = this.getInputData()
    for (let i = 0; i < items.length; i++) {
      const data = await this.helpers.httpRequest({
        method: "POST",
        url: process.env.KORE_DOT_ENDPOINT,
        headers: { authorization: "Bearer " + process.env.KORE_DOT_KEY },
        body: {
          kind: this.getNodeParameter("kind", i),
          text: this.getNodeParameter("text", i),
          date: this.getNodeParameter("date", i, ""),
        },
        json: true,
      })
      output.push({ json: { ...items[i].json, koreDot: data }, pairedItem: { item: i } })
    }
    return [output]
  }
}
module.exports = { KoreDot }
