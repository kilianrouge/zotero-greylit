# Synthetic PDFs reproducing layouts seen in grey literature.
import sys
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas
W, H = A4
out = sys.argv[1]

def body(c, y, lines, size=10):
    c.setFont("Helvetica", size)
    for l in lines:
        c.drawString(60, y, l); y -= size * 1.4
    return y

# 1. Chrome "Save as PDF" of a ministry web page (header: date + title, footer: URL + page counter)
c = canvas.Canvas(f"{out}/chrome_print.pdf", pagesize=A4)
c.setCreator("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
c.setProducer("Skia/PDF m131")
c.setTitle("Sobriété énergétique : un plan pour réduire notre consommation d'énergie | Ministère de l'Économie")
url = "https://www.economie.gouv.fr/actualites/sobriete-energetique-plan-reduire-consommation"
for p in range(1, 4):
    c.setFont("Helvetica", 8)
    c.drawString(20, H - 15, "03/12/2026 14:22")
    c.drawString(200, H - 15, "Sobriété énergétique : un plan pour réduire notre consommation d'énergie | Ministère de l'Économie")
    c.drawString(20, 12, url)
    c.drawString(W - 50, 12, f"{p}/3")
    if p == 1:
        c.setFont("Helvetica-Bold", 22)
        c.drawString(60, H - 90, "Sobriété énergétique : un plan pour réduire")
        c.drawString(60, H - 116, "notre consommation d'énergie")
        body(c, H - 150, ["Publié le 6 octobre 2022", "Le Gouvernement a présenté le plan de sobriété énergétique.", "Objectif : réduire de 10 % la consommation d'énergie d'ici 2024 par rapport à 2019."] * 3)
    else:
        body(c, H - 80, ["Les mesures concernent l'État, les entreprises, les collectivités et les citoyens."] * 10)
    c.showPage()
c.save()

# 2. Inspection report cover page (CGAAER), all-caps names
c = canvas.Canvas(f"{out}/cgaaer.pdf", pagesize=A4)
c.setProducer("Microsoft® Word pour Microsoft 365")
c.setFont("Helvetica-Bold", 11)
c.drawString(60, H - 60, "MINISTÈRE DE L'AGRICULTURE ET DE LA SOUVERAINETÉ ALIMENTAIRE")
c.setFont("Helvetica", 10)
c.drawString(60, H - 90, "CONSEIL GÉNÉRAL DE L'ALIMENTATION, DE L'AGRICULTURE ET DES ESPACES RURAUX")
c.drawString(60, H - 120, "Rapport CGAAER n° 23052")
c.setFont("Helvetica-Bold", 20)
c.drawString(60, H - 220, "Mise en gestion durable")
c.drawString(60, H - 245, "de la forêt française privée")
c.setFont("Helvetica", 10)
y = body(c, H - 300, ["établi par", "Philippe VINÇON, inspecteur général de l'agriculture",
                       "Claire HUBERT, ingénieure générale des ponts, des eaux et des forêts",
                       "Hervé PARMENTIER, inspecteur général de l'agriculture", "", "Mars 2024"])
c.showPage()
c.setFont("Helvetica", 10)
body(c, H - 80, ["SOMMAIRE", "Résumé ........ 5", "Liste des recommandations ........ 7"])
c.showPage()
c.save()

# 3. DG Trésor Trésor-Éco note
c = canvas.Canvas(f"{out}/tresor_eco.pdf", pagesize=A4)
c.setFont("Helvetica-Bold", 9)
c.drawString(60, H - 40, "TRÉSOR-ÉCO n° 356 • Février 2025")
c.drawString(400, H - 40, "Direction générale du Trésor")
c.setFont("Helvetica-Bold", 18)
c.drawString(60, H - 90, "Les enjeux économiques de la redistribution")
c.drawString(60, H - 112, "vers les familles")
c.setFont("Helvetica", 9)
body(c, H - 140, ["Marie DUPONT, Jean MARTIN", "",
                  "Tournée à l'origine vers le soutien à la natalité, la politique familiale a aujourd'hui un triple objectif.",
                  "Elle contribue à la compensation des charges de famille et aide les familles vulnérables."], 9)
c.showPage()
c.setFont("Helvetica", 9)
body(c, 200, ["Éditeur : Ministère de l'Économie, des Finances et de la Souveraineté industrielle et numérique",
              "Direction générale du Trésor, 139, rue de Bercy 75575 Paris CEDEX 12",
              "Directeur de la Publication : Bertrand Dumont", "ISSN 1777-8050 (version imprimée)",
              "eISSN 2417-9620 (version en ligne)"], 9)
c.showPage()
c.save()
print("ok")
