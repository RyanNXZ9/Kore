import { test, expect } from "bun:test"
import { parseChartSource, tableChart } from "./kore-data"

test("Kore preserves negative values, decimal commas and zero without filling missing samples", () => {
  const chart = parseChartSource("Mês;Saldo;Taxa\nJan;-1.210,50;0\nFev;3,75;0")
  expect(chart?.series.map(s=>s.values)).toEqual([[-1210.5,3.75],[0,0]])
  expect(parseChartSource('{"labels":["A","B"],"values":[8]}')).toBeNull()
  expect(parseChartSource('{"labels":["A","B"],"values":[8,null]}')).toBeNull()
  expect(parseChartSource("Mês;Valor\nJan;\nFev;0")).toBeNull()
})

test("Kore offers a chart for numeric answer tables and leaves code and text tables alone", () => {
  const table = "| Mês | Pedidos |\n| --- | ---: |\n| Jan | 5 |\n| Fev | 2 |"
  expect(parseChartSource(tableChart(table)!)?.type).toBe("line")
  expect(tableChart(table.replace("5","pendente"))).toBeUndefined()
  expect(tableChart("```md\n"+table+"\n```")).toBeUndefined()
})
