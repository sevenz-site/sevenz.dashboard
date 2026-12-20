# The .xlsx files `qa:spreadsheet-import` reads, written by openpyxl so the reader is checked
# against a file it did not write itself. Run from the repo root: python qa/fixtures/make-spreadsheets.py
from openpyxl import Workbook

wb = Workbook()
ws = wb.active
ws.title = "Inventario"
ws.append(["BODEGA LA ESQUINA"])
ws.append([])
ws.append(["Cant.", "Precio de costo", "Artículo", "P.V.P", "Código de barras", "Rubro", "Proveedor", "Total"])
ws.append([20, 1, "Harina PAN 1 kg", 1.5, 7591002000011, "Víveres", "Distribuidora Lara & Hijos", 20])
ws.append([10.5, 1.2000000000000002, "Azúcar Montalbán", 1.6, None, "Víveres", None, 12.6])
ws.append([])
ws.append([0, 3, "Aceite <Vatel> 1 L", None, "ABC", "Víveres", None, None])
ws.append([-2, None, "Refresco 2 L", 2.25, None, "Bebidas", None, None])
ws.append([None, None, "TOTAL", None, None, None, None, 32.6])
for row in ws.iter_rows(min_row=4, max_row=8):
    row[1].number_format = '"$"#,##0.00'
    row[3].number_format = "[$€-2] #,##0.00"
hidden = wb.create_sheet("Listas")
hidden.append(["x"])
hidden.sheet_state = "hidden"
second = wb.create_sheet("Ropa")
second.append(["Producto", "Talla", "Color", "Precio Bs", "Precio $"])
second.append(["Camisa Polo", "M", "Azul", 9000, 12])
second.append(["Camisa Polo", "L", "Azul", 9000, 12])
second.append(["Camisa Polo M", "M", "Rojo", 9000, 13])
wb.save("qa/fixtures/inventory.xlsx")
